import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyBanner, bannerDefaults, bannerLayout, extendEdges, eyeletCount, eyeletPositions } from '../src/geometry/banner.ts';
import { createDocument, type VectorDocument } from '../src/document/model.ts';
import type { Pixels } from '../src/bitmap/bitmapEffects.ts';

const IN = 96, MM = 96 / 25.4;
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const eyelets = () => bannerDefaults().eyelets!;

test('quantidade por lado: no máximo a distância (arredonda para cima) e por número', () => {
  // Exemplo do TraceDraw: 71 pol com no máximo 24 pol → 4 ilhós a 23,67 pol.
  assert.equal(eyeletCount(71 * IN, 'spacing', 24 * IN, 0), 4);
  assert.equal(eyeletCount(48 * IN, 'spacing', 24 * IN, 0), 3);
  assert.equal(eyeletCount(10 * IN, 'spacing', 24 * IN, 0), 2);
  assert.equal(eyeletCount(10 * IN, 'count', 0, 5), 5);
  assert.equal(eyeletCount(10 * IN, 'count', 0, 1), 2);
  assert.equal(eyeletCount(0, 'spacing', 24 * IN, 0), 1);
});

test('banner 72 × 24 pol: cantos a 12,7 mm da borda acabada e no máximo 609,6 mm entre ilhós', () => {
  const f = { x: 0, y: 0, width: 72 * IN, height: 24 * IN }, e = eyelets(), list = eyeletPositions(f, e)!;
  // Lado de 71 pol → 4 por lado; lado de 23 pol → 2 (só os cantos). Total: 4 cantos + 2 + 2 = 8.
  assert.equal(list.length, 8);
  const xs = [...new Set(list.map(p => p.x.toFixed(4)))].map(Number).sort((a, b) => a - b);
  close(xs[0], 12.7 * MM); close(xs.at(-1)!, 72 * IN - 12.7 * MM);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] <= 609.6 * MM + 1e-6);
  close(xs[1] - xs[0], 71 * IN / 3);
  assert.ok(list.some(p => Math.abs(p.x - 12.7 * MM) < 1e-6 && Math.abs(p.y - 12.7 * MM) < 1e-6));
});

test('lados e cantos podem ser desligados; quantidade por lado sem duplicar cantos', () => {
  const f = { x: 10, y: 20, width: 1000, height: 500 }, e = { ...eyelets(), mode: 'count' as const, count: 4 };
  assert.equal(eyeletPositions(f, e)!.length, 4 + 2 * 2 + 2 * 2);
  assert.equal(eyeletPositions(f, { ...e, edges: { corners: false, top: true, bottom: false, left: false, right: false } })!.length, 2);
  assert.equal(eyeletPositions(f, { ...e, edges: { corners: true, top: false, bottom: false, left: false, right: false } })!.length, 4);
  // Não cabe: afastamento maior que metade do lado.
  assert.equal(eyeletPositions({ x: 0, y: 0, width: 60, height: 40 }, { ...e, inset: 25 }), null);
});

test('layout: tamanho final centrado na origem, bainha e área segura', () => {
  const o = { ...bannerDefaults(), finished: { width: 1000, height: 400 } };
  const l = bannerLayout({ x: 0, y: 0, width: 800, height: 600 }, o);
  assert.deepEqual(l.finished, { x: -100, y: 100, width: 1000, height: 400 });
  close(l.outer.x, -100 - 96); close(l.outer.width, 1000 + 192);
  close(l.safe!.x, -100 + 96); close(l.safe!.height, 400 - 192);
});

test('bordas esticadas e espelhadas', () => {
  // Imagem 3×1: valores 10, 20, 30.
  const src: Pixels = { width: 3, height: 1, data: new Uint8ClampedArray([10, 10, 10, 255, 20, 20, 20, 255, 30, 30, 30, 255]) };
  const row = (p: Pixels, y: number) => Array.from({ length: p.width }, (_, x) => p.data[(y * p.width + x) * 4]);
  const st = extendEdges(src, 2, 'stretch'), mi = extendEdges(src, 2, 'mirror');
  assert.equal(st.width, 7); assert.equal(st.height, 5);
  assert.deepEqual(row(st, 2), [10, 10, 10, 20, 30, 30, 30]);
  assert.deepEqual(row(mi, 2), [20, 10, 10, 20, 30, 30, 20]);
  // Meio transparente (com 1 pixel de sobreposição) numa imagem maior.
  const big: Pixels = { width: 5, height: 5, data: new Uint8ClampedArray(100).fill(200) }, out = extendEdges(big, 1, 'stretch');
  assert.equal(out.data[(3 * 7 + 3) * 4 + 3], 0);
  assert.equal(out.data[(1 * 7 + 1) * 4 + 3], 200);
});

test('aplicar: página vira a borda da bainha, desenho deslocado, camadas Bainha e Acabamento', () => {
  let n = 0; const uuid = () => `id-${++n}`;
  const doc: VectorDocument = { ...createDocument(), artboard: { width: 72 * IN, height: 24 * IN }, guides: [{ id: 'g', axis: 'x', position: 100 }], objects: [{ id: 'a', type: 'rectangle', name: 'R', x: 0, y: 0, width: 10, height: 10, fill: '#ff0000' }] };
  const r = applyBanner(doc, { x: 0, y: 0, ...doc.artboard }, bannerDefaults(), 'data:image/png;base64,AA==', uuid);
  close(r.artboard.width, 72 * IN + 2 * 96); close(r.artboard.height, 24 * IN + 2 * 96);
  assert.deepEqual(r.layers.map(l => [l.name, l.printable]), [['Bainha', true], ['Camada 1', true], ['Acabamento', false]]);
  const moved = r.objects.find(o => o.id === 'a')!;
  assert.deepEqual(moved.transform, [1, 0, 0, 1, 96, 96]);
  assert.equal(r.guides[0].position, 196);
  assert.equal(r.eyelets, 8);
  assert.equal(r.objects.filter(o => o.name === 'Ilhós').length, 8);
  assert.equal(r.objects.filter(o => o.name === 'Marca do ilhós').length, 8);
  const finished = r.objects.find(o => o.name === 'Borda acabada')!;
  assert.equal(finished.stroke, '#ff00ff'); close(finished.x, 96);
  assert.ok(r.objects.find(o => o.name === 'Área segura')!.strokeDash);
  assert.equal(r.objects.find(o => o.type === 'image')!.layer, r.layers[0].id);
  const ring = r.objects.find(o => o.name === 'Ilhós')!; close(ring.width, 19.05 * MM);
  // Cor sólida: caminho com furo (evenodd).
  const solid = applyBanner(doc, { x: 0, y: 0, ...doc.artboard }, { ...bannerDefaults(), hem: { kind: 'solid', size: 96, color: '#123456' } }, undefined, uuid);
  const hem = solid.objects.find(o => o.type === 'path')!; assert.equal(hem.fillRule, 'evenodd'); assert.equal(hem.fill, '#123456');
});
