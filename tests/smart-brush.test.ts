import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addReference, applyAffinity, sampleColor } from '../src/bitmap/smartBrush.ts';

// Foto 20×4: metade esquerda vermelha (objeto), metade direita azul (fundo).
const W = 20, H = 4, photo = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, red = x < 10; photo[i] = red ? 220 : 20; photo[i + 1] = 30; photo[i + 2] = red ? 30 : 220; photo[i + 3] = 255; }

test('pincel inteligente: a pincelada só vale onde a cor da foto é parecida com a do ponto de partida', () => {
  const refs: number[][] = [], c = sampleColor(photo, W, H, 3, 2, 1)!;
  addReference(refs, c, 28);
  addReference(refs, sampleColor(photo, W, H, 4, 2, 1)!, 28);
  assert.equal(refs.length, 1, 'cores parecidas viram uma só referência');
  const stroke = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) stroke[i * 4 + 3] = 255; // pincelada passou por cima de tudo
  applyAffinity(stroke, W, H, 0, 0, photo, W, refs, 28);
  assert.equal(stroke[(2 * W + 5) * 4 + 3], 255, 'sobre o vermelho continua pintado');
  assert.equal(stroke[(2 * W + 15) * 4 + 3], 0, 'sobre o azul não pinta');
});

test('pincel inteligente: recorte da pincelada, referências novas e pixels transparentes', () => {
  const refs: number[][] = [[220, 30, 30]];
  addReference(refs, [20, 30, 220], 28);
  assert.equal(refs.length, 2, 'cor diferente vira nova referência');
  const stroke = new Uint8ClampedArray(4 * 2 * 4); for (let i = 0; i < 8; i++) stroke[i * 4 + 3] = 255;
  applyAffinity(stroke, 4, 2, 8, 1, photo, W, [[220, 30, 30]], 28); // região x 8–11, y 1–2: vermelho até x=9, azul depois
  assert.deepEqual([stroke[3], stroke[7], stroke[11], stroke[15]], [255, 255, 0, 0]);
  const clear = new Uint8ClampedArray([0, 0, 0, 0]);
  assert.equal(sampleColor(clear, 1, 1, 0, 0, 1), null);
});
