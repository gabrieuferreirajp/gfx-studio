import test from 'node:test';
import assert from 'node:assert/strict';
import { createObject, type VectorObject } from '../src/document/model.ts';
import { pageEntry, snapEntries, snapEntry, snapLabels, snapToEntries } from '../src/geometry/pointSnap.ts';

const rect = (id: string, x: number, y: number, w: number, h: number): VectorObject => ({ ...createObject('rectangle', x, y, '#ff0000'), id, width: w, height: h });
const ellipse = (id: string, x: number, y: number, w: number, h: number): VectorObject => ({ ...createObject('ellipse', x, y, '#00ff00'), id, width: w, height: h });
const page = { width: 794, height: 1123 };

test('encaixe: perto do canto de um retângulo encosta no nó, mesmo estando também perto de duas bordas', () => {
  const entries = snapEntries([rect('a', 100, 100, 200, 100)], page);
  const s = snapToEntries({ x: 104, y: 103 }, entries, 8);
  assert.deepEqual(s && { x: s.x, y: s.y, kind: s.kind }, { x: 100, y: 100, kind: 'node' });
});

test('encaixe: meio do lado, centro e borda têm tipos próprios', () => {
  const entries = snapEntries([rect('a', 100, 100, 200, 100)], page);
  assert.equal(snapToEntries({ x: 200, y: 103 }, entries, 8)?.kind, 'mid');
  const c = snapToEntries({ x: 202, y: 148 }, entries, 8); assert.equal(c?.kind, 'center'); assert.equal(c?.x, 200); assert.equal(c?.y, 150);
  const e = snapToEntries({ x: 150, y: 104 }, entries, 8); assert.equal(e?.kind, 'edge'); assert.equal(e?.y, 100); assert.equal(e?.x, 150);
});

test('encaixe: fora do alcance não encaixa', () => {
  const entries = snapEntries([rect('a', 100, 100, 200, 100)], page);
  assert.equal(snapToEntries({ x: 150, y: 130 }, entries, 8), null);
  assert.equal(snapToEntries({ x: 90, y: 90 }, entries, 8), null, 'a 14 px do canto, fora do alcance de 8 px');
  assert.equal(snapToEntries({ x: 95, y: 95 }, entries, 8)?.kind, 'node', 'a 7,1 px do canto, dentro do alcance');
});

test('encaixe: a elipse tem só quatro nós (os pontos cardeais) e o centro', () => {
  const e = snapEntry(ellipse('e', 0, 0, 200, 100))!;
  assert.equal(e.points.filter(p => p.kind === 'node').length, 4);
  assert.ok(e.points.some(p => p.kind === 'center' && p.x === 100 && p.y === 50));
});

test('encaixe: objetos ignorados e ocultos não atraem (o que se está editando não encaixa em si mesmo)', () => {
  const a = rect('a', 100, 100, 50, 50), b = rect('b', 300, 100, 50, 50);
  const entries = snapEntries([a, b], page, { ignore: new Set(['a']) });
  assert.equal(snapToEntries({ x: 102, y: 102 }, entries, 8), null);
  assert.equal(snapToEntries({ x: 302, y: 102 }, entries, 8)?.kind, 'node');
  const hidden = snapEntries([a, b], page, { skip: o => o.id === 'b' });
  assert.equal(snapToEntries({ x: 302, y: 102 }, hidden, 8), null);
});

test('encaixe: a página atrai cantos, meio dos lados e bordas', () => {
  const entries = snapEntries([], page);
  assert.equal(snapToEntries({ x: 3, y: 4 }, entries, 8)?.kind, 'page');
  assert.equal(snapToEntries({ x: 397, y: 561 }, entries, 8)?.kind, 'page');
  const edge = snapToEntries({ x: 200, y: 5 }, entries, 8); assert.equal(edge?.kind, 'edge'); assert.equal(edge?.y, 0);
  void pageEntry;
});

test('encaixe: texto encaixa pela caixa e o resultado fica guardado por objeto', () => {
  const t = { ...createObject('text', 50, 50, '#000000'), id: 't', width: 100, height: 40 } as VectorObject;
  const first = snapEntry(t), again = snapEntry(t);
  assert.ok(first && first === again, 'mesmo objeto, mesmo resultado');
  assert.equal(snapToEntries({ x: 152, y: 91 }, snapEntries([t], page), 8)?.kind, 'node');
  assert.notEqual(snapEntry({ ...t }), first, 'objeto novo, cálculo novo');
});

test('encaixe: nomes dos tipos em português', () => {
  assert.deepEqual(snapLabels, { node: 'Nó', mid: 'Meio', center: 'Centro', edge: 'Borda', page: 'Página' });
});

test('encaixe: 300 objetos, 1.000 consultas em bem menos de 1 segundo', () => {
  const objs = Array.from({ length: 300 }, (_, i) => rect(`o${i}`, (i % 20) * 40, Math.floor(i / 20) * 40, 36, 36));
  const entries = snapEntries(objs, page);
  const t = performance.now(); let hits = 0;
  for (let i = 0; i < 1000; i++) if (snapToEntries({ x: (i * 7) % 800, y: (i * 13) % 600 }, entries, 8)) hits++;
  const ms = performance.now() - t;
  assert.ok(ms < 500, `${ms.toFixed(0)} ms`); assert.ok(hits > 100);
});
