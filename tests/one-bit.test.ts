import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BAYER8, convertOneBit, effectiveDpi, grayOf, type OneBitMethod } from '../src/bitmap/oneBit.ts';
import type { Pixels } from '../src/bitmap/bitmapEffects.ts';

/** Imagem w×h com cinza uniforme (ou dado por função), opaca. */
function image(w: number, h: number, value: number | ((x: number, y: number) => number), alpha = 255): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, v = typeof value === 'number' ? value : value(x, y); data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = alpha; }
  return { width: w, height: h, data };
}
const whites = (p: Pixels) => { let n = 0; for (let i = 0; i < p.data.length; i += 4) if (p.data[i] === 255) n++; return n; };
const methods: OneBitMethod[] = ['lineArt', 'ordered', 'halftone', 'floyd', 'jarvis', 'stucki'];

test('matriz de Bayer 8×8 tem os 64 valores e a primeira linha clássica', () => {
  assert.deepEqual(BAYER8[0], [0, 32, 8, 40, 2, 34, 10, 42]);
  assert.deepEqual(BAYER8.flat().sort((a, b) => a - b), Array.from({ length: 64 }, (_, i) => i));
});

test('arte de linha: limiar 128 e intensidade somando (i − 50)·2,55', () => {
  const ramp = image(4, 1, x => [0, 127, 128, 255][x]);
  assert.deepEqual([...convertOneBit(ramp, { method: 'lineArt' }).data].filter((_, i) => i % 4 === 0), [0, 0, 255, 255]);
  // Intensidade 51 soma 2,55: o 127 passa a branco.
  assert.deepEqual([...convertOneBit(ramp, { method: 'lineArt', intensity: 51 }).data].filter((_, i) => i % 4 === 0), [0, 255, 255, 255]);
  // Intensidade 0 tira 127,5 (o branco vira cinza escuro); 100 soma 127,5.
  assert.equal(whites(convertOneBit(image(3, 3, 255), { method: 'lineArt', intensity: 0 })), 0);
  assert.equal(whites(convertOneBit(image(3, 3, 120), { method: 'lineArt', intensity: 100 })), 9);
});

test('ordenado (Bayer): saída exata e meio cinza com metade dos pixels brancos', () => {
  const out = convertOneBit(image(8, 8, 128), { method: 'ordered' });
  assert.equal(whites(out), 32);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) assert.equal(out.data[(y * 8 + x) * 4], BAYER8[y][x] < 32 ? 255 : 0);
  assert.equal(whites(convertOneBit(image(8, 8, 0), { method: 'ordered' })), 0);
  assert.equal(whites(convertOneBit(image(8, 8, 255), { method: 'ordered' })), 64);
});

test('difusão de erro preserva o tom médio (Floyd-Steinberg, Jarvis e Stucki)', () => {
  for (const method of ['floyd', 'jarvis', 'stucki'] as const) for (const value of [64, 128, 192]) {
    const out = convertOneBit(image(64, 64, value), { method }), ratio = whites(out) / (64 * 64);
    assert.ok(Math.abs(ratio - value / 255) < 0.03, `${method} ${value}: ${ratio}`);
  }
  // Floyd-Steinberg num cinza 128 começa branco (128 ≥ 128) e o erro negativo alterna.
  const fs = convertOneBit(image(4, 1, 128), { method: 'floyd' });
  assert.deepEqual([...fs.data].filter((_, i) => i % 4 === 0), [255, 0, 255, 0]);
});

test('meio-tom: cobertura acompanha o tom nas três formas de ponto', () => {
  for (const shape of ['round', 'line', 'square'] as const) for (const value of [51, 128, 204]) {
    const out = convertOneBit(image(120, 120, value), { method: 'halftone', shape, dpi: 300, lpi: 30, angle: 45 }), ratio = whites(out) / (120 * 120);
    assert.ok(Math.abs(ratio - value / 255) < 0.06, `${shape} ${value}: ${ratio}`);
  }
  assert.equal(whites(convertOneBit(image(40, 40, 255), { method: 'halftone' })), 1600);
  assert.equal(whites(convertOneBit(image(40, 40, 0), { method: 'halftone' })), 0);
});

test('todos os métodos só produzem preto ou branco; transparente sobre branco', () => {
  const ramp = image(32, 8, x => x * 8);
  for (const method of methods) { const out = convertOneBit(ramp, { method }); for (let i = 0; i < out.data.length; i += 4) { assert.ok(out.data[i] === 0 || out.data[i] === 255); assert.equal(out.data[i + 3], 255); } }
  assert.equal(grayOf(image(1, 1, 0, 0))[0], 255);
  const clear = convertOneBit(image(2, 2, 0, 0), { method: 'floyd' });
  assert.equal(clear.data[0], 255); assert.equal(clear.data[3], 0);
});

test('resolução efetiva do bitmap', () => {
  assert.equal(effectiveDpi(300, 96), 300);
  assert.equal(effectiveDpi(600, 192), 300);
});
