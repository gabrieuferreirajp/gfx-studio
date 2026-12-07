import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agreeSecondPass, averageMasks, decontaminate, flipInputH, flipMaskH, guidedRefine, maskBounds, mergeSecondPass, secondPassRect } from '../src/bitmap/removeBackground.ts';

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

test('segunda passada: acha a caixa do objeto, adiciona margem e recusa quando não compensa', () => {
  const size = 100, mask = new Float32Array(size * size);
  for (let y = 20; y < 50; y++) for (let x = 30; x < 70; x++) mask[y * size + x] = 1;
  const b = maskBounds(mask, size)!;
  assert.deepEqual([b.x, b.y, b.w, b.h], [0.3, 0.2, 0.4, 0.3]);
  const r = secondPassRect(b)!;
  assert.ok(r.x < b.x && r.y < b.y && r.x + r.w > b.x + b.w && r.y + r.h > b.y + b.h, 'a região tem margem');
  assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1 && r.y + r.h <= 1, 'e fica dentro da imagem');
  assert.equal(maskBounds(new Float32Array(size * size), size), null, 'sem objeto');
  assert.equal(secondPassRect({ x: 0.02, y: 0.02, w: 0.95, h: 0.95 }), null, 'objeto que já ocupa quase tudo: ampliar não ganha nada');
  assert.equal(secondPassRect({ x: 0.5, y: 0.5, w: 0.02, h: 0.02 }), null, 'mancha minúscula: provável ruído');
});

test('segunda passada: só vale se concordar com a primeira sobre o tamanho do objeto', () => {
  const size = 100, first = new Float32Array(size * size), rect = { x: 0.2, y: 0.1, w: 0.6, h: 0.6 };
  for (let y = 15; y < 60; y++) for (let x = 30; x < 70; x++) first[y * size + x] = 1;
  const same = new Float32Array(size * size), other = new Float32Array(size * size);
  const objectFraction = (1800) / (0.6 * size * 0.6 * size); // 40×45 px do objeto numa região de 60×60
  for (let i = 0; i < same.length * objectFraction; i++) same[i] = 1;
  for (let i = 0; i < other.length * 0.05; i++) other[i] = 1;
  assert.ok(agreeSecondPass(first, size, rect, same), 'mesmo tamanho: aceita');
  assert.ok(!agreeSecondPass(first, size, rect, other), 'achou só 5% do que a primeira achou: descarta');
});

test('segunda passada: cola a máscara nova dentro da região e não mexe fora dela', () => {
  const w = 40, h = 40, base = new Uint8ClampedArray(w * h).fill(100), second = new Float32Array(16 * 16).fill(1);
  const out = mergeSecondPass(base, w, h, second, 16, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  assert.equal(out[2 * w + 2], 100, 'fora da região fica igual');
  assert.equal(out[20 * w + 20], 255, 'no centro vale a máscara da segunda passada');
  assert.ok(out[10 * w + 20] > 100 && out[10 * w + 20] < 255, 'na borda da região a mistura é gradual');
});

test('limpar cor da borda: tira o azul do fundo antigo dos pixels de transição e deixa o resto igual', () => {
  const w = 64, h = 8, data = new Uint8ClampedArray(w * h * 4), alpha = new Uint8ClampedArray(w * h);
  // Objeto vermelho à esquerda, fundo azul à direita; nas colunas 30–32 a foto mistura as duas cores pela opacidade.
  const ramp: Record<number, number> = { 30: 0.75, 31: 0.5, 32: 0.25 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = x < 30 ? 1 : x > 32 ? 0 : ramp[x], i = y * w + x;
    data[i * 4] = Math.round(255 * a); data[i * 4 + 1] = 0; data[i * 4 + 2] = Math.round(255 * (1 - a)); data[i * 4 + 3] = 255; alpha[i] = Math.round(a * 255);
  }
  const out = decontaminate({ width: w, height: h, data }, alpha), row = 4 * w;
  for (const x of [30, 31, 32]) {
    const blueBefore = data[(row + x) * 4 + 2], blueAfter = out[(row + x) * 4 + 2];
    assert.ok(blueAfter < blueBefore / 2, `coluna ${x}: o azul do fundo cai (${blueBefore} → ${blueAfter})`);
    assert.ok(out[(row + x) * 4] > 200, `coluna ${x}: a cor passa a ser a do objeto (vermelho ${out[(row + x) * 4]})`);
  }
  for (const x of [5, 29, 33, 60]) for (let c = 0; c < 4; c++) assert.equal(out[(row + x) * 4 + c], data[(row + x) * 4 + c], 'miolo do objeto e fundo oculto não mudam');
  const solid = new Uint8ClampedArray(w * h).fill(255);
  assert.deepEqual([...decontaminate({ width: w, height: h, data }, solid)], [...data], 'sem transição, nada muda');
});
