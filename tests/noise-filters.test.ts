import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyNoise, noiseOrder, medianFilter, seeded } from '../src/bitmap/noiseFilters.ts';
import type { Pixels } from '../src/bitmap/bitmapEffects.ts';

function flat(w: number, h: number, v: number, a = 255): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = a; }
  return { width: w, height: h, data };
}
const std = (p: Pixels, c = 0) => { let s = 0, s2 = 0; const n = p.width * p.height; for (let i = 0; i < n; i++) { const v = p.data[i * 4 + c]; s += v; s2 += v * v; } const m = s / n; return Math.sqrt(Math.max(0, s2 / n - m * m)); };

test('os 5 filtros de ruído rodam e mantêm tamanho e transparência', () => {
  for (const kind of noiseOrder) {
    const src = flat(30, 30, 128); src.data[3] = 0;
    const out = applyNoise(src, kind);
    assert.equal(out.data.length, src.data.length, kind);
    assert.equal(out.data[3], 0, `${kind}: alfa mantido`);
    assert.ok(out.data.every(v => Number.isFinite(v)), kind);
  }
});
test('Adicionar ruído: quantidade 0 não muda; maior quantidade espalha mais; mesma semente repete', () => {
  const src = flat(40, 40, 128);
  assert.deepEqual([...applyNoise(src, 'add', { amount: 0 }).data], [...src.data]);
  const a = applyNoise(src, 'add', { amount: 10, seed: 1 }), b = applyNoise(src, 'add', { amount: 50, seed: 1 }), c = applyNoise(src, 'add', { amount: 10, seed: 1 });
  assert.ok(std(b) > std(a) * 3, `${std(a)} vs ${std(b)}`);
  assert.deepEqual([...a.data], [...c.data]);
  for (const g of ['uniform', 'gaussian'] as const) assert.ok(std(applyNoise(src, 'add', { amount: 20, distribution: g, seed: 2 })) > 5, g);
});
test('Adicionar ruído monocromático usa o mesmo valor nos três canais', () => {
  const out = applyNoise(flat(20, 20, 100), 'add', { amount: 30, monochrome: true, seed: 3 });
  for (let i = 0; i < 400; i++) { assert.equal(out.data[i * 4], out.data[i * 4 + 1]); assert.equal(out.data[i * 4], out.data[i * 4 + 2]); }
  const color = applyNoise(flat(20, 20, 100), 'add', { amount: 30, monochrome: false, seed: 3 });
  assert.ok([...Array(400).keys()].some(i => color.data[i * 4] !== color.data[i * 4 + 1]));
});
test('Reduzir ruído, Mediana e Poeira e riscos diminuem o ruído', () => {
  const noisy = applyNoise(flat(48, 48, 128), 'add', { amount: 25, seed: 5 }), before = std(noisy);
  assert.ok(std(applyNoise(noisy, 'reduce', { strength: 8, preserve: 0, colorNoise: 100, sharpen: 0 })) < before * 0.7, 'reduzir');
  assert.ok(std(applyNoise(noisy, 'median', { radius: 2 })) < before * 0.5, 'mediana');
  assert.ok(std(applyNoise(noisy, 'dust', { radius: 2, threshold: 0 })) < before * 0.5, 'poeira');
  assert.ok(std(applyNoise(noisy, 'despeckle')) <= before, 'manchas');
});
test('Poeira e riscos tira pontos isolados e o limiar protege o resto', () => {
  const src = flat(21, 21, 100); src.data[(10 * 21 + 10) * 4] = src.data[(10 * 21 + 10) * 4 + 1] = src.data[(10 * 21 + 10) * 4 + 2] = 255;
  assert.equal(applyNoise(src, 'dust', { radius: 2, threshold: 40 }).data[(10 * 21 + 10) * 4], 100);
  assert.equal(applyNoise(src, 'dust', { radius: 2, threshold: 200 }).data[(10 * 21 + 10) * 4], 255);
});
test('Mediana preserva uma aresta nítida e confere com o cálculo direto', () => {
  const w = 16, h = 16, src = flat(w, h, 0); for (let y = 0; y < h; y++) for (let x = 8; x < w; x++) { const i = (y * w + x) * 4; src.data[i] = src.data[i + 1] = src.data[i + 2] = 255; }
  const out = medianFilter(src, 2);
  assert.equal(out[(8 * w + 3) * 4], 0); assert.equal(out[(8 * w + 12) * 4], 255);
  const rand = seeded(9), rnd = flat(12, 9, 0); for (let i = 0; i < rnd.data.length; i++) if (i % 4 < 3) rnd.data[i] = Math.floor(rand() * 256);
  const fast = medianFilter(rnd, 1);
  for (let y = 0; y < 9; y++) for (let x = 0; x < 12; x++) {
    const vals: number[] = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) vals.push(rnd.data[(Math.min(8, Math.max(0, y + dy)) * 12 + Math.min(11, Math.max(0, x + dx))) * 4 + 1]);
    vals.sort((a, b) => a - b); assert.equal(fast[(y * 12 + x) * 4 + 1], vals[4], `${x},${y}`);
  }
});
