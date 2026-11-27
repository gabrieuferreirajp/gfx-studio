import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageMasks, flipInputH, flipMaskH, guidedRefine } from '../src/bitmap/removeBackground.ts';

test('remover fundo: espelhar duas vezes devolve o original e a média junta as duas máscaras', () => {
  const m = new Float32Array([0, 0.25, 0.5, 1, 0, 0, 1, 1, 0.1, 0.2, 0.3, 0.4, 0, 1, 0, 1]);
  assert.deepEqual([...flipMaskH(flipMaskH(m, 4), 4)], [...m]);
  assert.deepEqual([...flipMaskH(m, 4)].slice(0, 4), [1, 0.5, 0.25, 0]);
  const input = new Float32Array(3 * 16).map((_, i) => i);
  assert.deepEqual([...flipInputH(flipInputH(input, 4), 4)], [...input]);
  assert.deepEqual([...averageMasks(new Float32Array([0, 1]), new Float32Array([1, 1]))], [0.5, 1]);
});

test('remover fundo: o filtro guiado encaixa a borda borrada da máscara no contorno real da foto', () => {
  const w = 400, h = 40, data = new Uint8ClampedArray(w * h * 4), mask = new Uint8ClampedArray(w * h);
  // Foto: objeto branco à direita de x=203 sobre fundo preto. Máscara da IA: transição borrada (x 194–206), com o meio fora do lugar.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = x >= 203 ? 255 : 0, i = y * w + x; data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    mask[i] = Math.round(Math.max(0, Math.min(1, (x - 194) / 12)) * 255);
  }
  const out = guidedRefine({ width: w, height: h, data }, mask, 50), row = 5 * w;
  const stepBefore = mask[row + 203] - mask[row + 202], stepAfter = out[row + 203] - out[row + 202];
  assert.ok(stepAfter > stepBefore * 2, `o degrau passa a cair no contorno real (${stepBefore} → ${stepAfter})`);
  assert.ok(out[row + 150] === 0 && out[row + 260] === 255, 'longe da borda nada muda');
  assert.equal(guidedRefine({ width: w, height: h, data }, mask, 0), mask, 'força 0 não mexe');
});
