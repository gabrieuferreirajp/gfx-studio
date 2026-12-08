import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteSegment, joinNodes, type EditablePath } from '../src/geometry/nodeGeometry.ts';

const n = (x: number, y: number) => ({ x, y, mode: 'corner' as const });
const square: EditablePath = { nodes: [n(0, 0), n(10, 0), n(10, 10), n(0, 10)], closed: true };

test('excluir trecho de contorno fechado abre a curva começando depois do trecho', () => {
  const r = deleteSegment(square, 1)!;
  assert.equal(r.closed, false);
  assert.deepEqual(r.nodes.map(p => [p.x, p.y]), [[10, 10], [0, 10], [0, 0], [10, 0]]);
});
test('excluir o trecho de fechamento (último → primeiro)', () => {
  const r = deleteSegment(square, 3)!;
  assert.equal(r.closed, false);
  assert.deepEqual(r.nodes.map(p => p.x), [0, 10, 10, 0]);
});
test('excluir trecho do meio de contorno aberto divide em dois', () => {
  const line: EditablePath = { nodes: [n(0, 0), n(10, 0), n(20, 0), n(30, 0)], closed: false };
  const r = deleteSegment(line, 1)!;
  assert.deepEqual(r.contours, [{ start: 0, end: 2, closed: false }, { start: 2, end: 4, closed: false }]);
});
test('excluir trecho da ponta descarta o nó que ficou sozinho', () => {
  const line: EditablePath = { nodes: [n(0, 0), n(10, 0), n(20, 0)], closed: false };
  const r = deleteSegment(line, 1)!;
  assert.deepEqual(r.nodes.map(p => p.x), [0, 10]); assert.equal(r.contours, undefined);
});
test('linha de um trecho só: excluir não deixa nada (a curva é removida)', () => {
  assert.equal(deleteSegment({ nodes: [n(0, 0), n(10, 0)], closed: false }, 0), null);
});
test('trecho inexistente (depois da última ponta de curva aberta) não muda nada', () => {
  assert.equal(deleteSegment({ nodes: [n(0, 0), n(10, 0), n(20, 0)], closed: false }, 2), null);
});
test('excluir trecho e juntar as pontas de novo fecha a curva', () => {
  const open = deleteSegment(square, 1)!;
  const r = joinNodes(open, 0, 3)!;
  assert.equal(r.closed, true); assert.equal(r.nodes.length, 3);
});
