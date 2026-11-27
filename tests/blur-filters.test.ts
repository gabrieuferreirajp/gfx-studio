import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyBlur, blurOrder, blurSpread, type BlurKind } from '../src/bitmap/blurFilters.ts';
import type { Pixels } from '../src/bitmap/bitmapEffects.ts';

/** Imagem 40×40: metade esquerda preta, metade direita branca, opaca. */
function halves(w = 40, h = 40): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, v = x < w / 2 ? 0 : 255; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255; }
  return { width: w, height: h, data };
}
const at = (p: Pixels, x: number, y: number) => p.data[(y * p.width + x) * 4];

test('os 11 desfoques do Photoshop rodam e mantêm o tamanho', () => {
  assert.equal(blurOrder.length, 11);
  for (const kind of blurOrder) {
    const out = applyBlur(halves(), kind);
    assert.equal(out.width, 40); assert.equal(out.height, 40); assert.equal(out.data.length, 40 * 40 * 4, kind);
    assert.ok(out.data.every(v => Number.isFinite(v)), kind);
  }
});

test('desfoques suavizam a borda entre preto e branco; longe dela nada muda', () => {
  for (const kind of ['blur', 'more', 'box', 'gaussian', 'shape', 'lens'] as BlurKind[]) {
    const out = applyBlur(halves(), kind, { radius: 4 });
    const edge = at(out, 20, 20);
    assert.ok(edge > 10 && edge < 245, `${kind}: borda ${edge}`);
    assert.ok(at(out, 2, 20) < 5 && at(out, 37, 20) > 250, `${kind}: longe da borda`);
  }
  // Movimento a 90° (vertical) não mistura as metades; a 0° (horizontal) mistura.
  assert.ok(at(applyBlur(halves(), 'motion', { angle: 90, distance: 10 }), 19, 20) < 5);
  assert.ok(at(applyBlur(halves(), 'motion', { angle: 0, distance: 10 }), 19, 20) > 50);
});

test('Média pinta tudo com a cor média; transparência é preservada', () => {
  const out = applyBlur(halves(), 'average');
  assert.ok(Math.abs(at(out, 0, 0) - 128) <= 1 && Math.abs(at(out, 39, 39) - 128) <= 1);
  const clear = halves(); for (let i = 3; i < clear.data.length; i += 4) if ((i >> 2) % 40 >= 20) clear.data[i] = 0;
  const g = applyBlur(clear, 'gaussian', { radius: 3 });
  // Borda com transparência não escurece nem clareia (cores pré-multiplicadas): o preto continua preto.
  assert.ok(g.data[(20 * 40 + 21) * 4] < 5 && g.data[(20 * 40 + 21) * 4 + 3] > 0 && g.data[(20 * 40 + 21) * 4 + 3] < 255);
});

test('superfície e inteligente preservam a aresta forte', () => {
  for (const kind of ['surface', 'smart'] as BlurKind[]) { const out = applyBlur(halves(), kind, { radius: 5, threshold: 20 }); assert.ok(at(out, 19, 20) < 5 && at(out, 20, 20) > 250, kind); }
  const edges = applyBlur(halves(), 'smart', { radius: 3, threshold: 20, mode: 'edges' });
  assert.ok(at(edges, 19, 20) === 255 && at(edges, 5, 20) === 0, 'somente arestas: branco na aresta, preto no resto');
});

test('pré-visualização reduzida usa raios proporcionais; margem para vetores', () => {
  const full = applyBlur(halves(80, 80), 'gaussian', { radius: 8 }), small = applyBlur(halves(40, 40), 'gaussian', { radius: 8 }, 0.5);
  assert.ok(Math.abs(at(full, 36, 40) - at(small, 18, 20)) < 20);
  assert.equal(blurSpread('gaussian', { radius: 5 }), 15); assert.equal(blurSpread('average'), 0);
});
