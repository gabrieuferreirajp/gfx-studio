import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addNodesAt, bulgeSegments, decodePath, elasticMove, encodePath, extendToClose, nodeBoxMatrix, nodesBounds, pointOnSegment, reverseDirection, segmentPoints, segmentsOfNodes, segmentsToCurve, segmentsToLine, stepNode, transformNodes, type EditablePath, type EditableNode } from '../src/geometry/nodeGeometry.ts';
import { createPathObject } from '../src/geometry/pathGeometry.ts';

const n = (x: number, y: number, extra: Partial<EditableNode> = {}): EditableNode => ({ x, y, mode: 'corner', ...extra });
const square = (): EditablePath => ({ nodes: [n(0, 0), n(100, 0), n(100, 100), n(0, 100)], closed: true });
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test('trecho dos nós marcados: o que chega ao nó; no 1º nó fechado, o de fechamento', () => {
  assert.deepEqual(segmentsOfNodes(square(), [0]), [3]);
  assert.deepEqual(segmentsOfNodes(square(), [2]), [1]);
  const open: EditablePath = { nodes: [n(0, 0), n(10, 0), n(20, 0)], closed: false };
  assert.deepEqual(segmentsOfNodes(open, [0]), [0]);
  assert.deepEqual(segmentsOfNodes(open, [2, 1]), [0, 1]);
});

test('Para curva e Para linha pelos nós marcados', () => {
  const curved = segmentsToCurve(square(), [1]);
  assert.ok(segmentPoints(curved, 0)!.curved);
  assert.ok(!segmentPoints(curved, 1)!.curved);
  const back = segmentsToLine(curved, [1]);
  assert.ok(!segmentPoints(back, 0)!.curved);
});

test('+ divide os trechos e mantém a marcação: 4, 8, 16 nós', () => {
  let p = square(), sel = [0, 1, 2, 3];
  for (const expected of [8, 16]) { const r = addNodesAt(p, sel); p = r.path; sel = r.selection; assert.equal(p.nodes.length, expected); assert.equal(sel.length, expected); }
  // Os nós novos ficam no meio dos lados.
  const r = addNodesAt(square(), [1]);
  assert.deepEqual(r.selection, [1, 2]);
  assert.deepEqual([r.path.nodes[1].x, r.path.nodes[1].y], [50, 0]);
});

test('Inverter direção mantém a forma e o 1º nó do contorno fechado', () => {
  const p: EditablePath = { nodes: [n(0, 0, { outgoing: { x: 30, y: -20 } }), n(100, 0, { incoming: { x: 70, y: -20 } }), n(100, 100), n(0, 100)], closed: true };
  const { path: r, map } = reverseDirection(p);
  assert.deepEqual(r.nodes.map(x => [x.x, x.y]), [[0, 0], [0, 100], [100, 100], [100, 0]]);
  assert.deepEqual(map, [0, 3, 2, 1]);
  // O trecho curvo continua o mesmo, agora percorrido ao contrário.
  for (const t of [0.25, 0.5, 0.75]) { const a = pointOnSegment(p, 0, t), b = pointOnSegment(r, 3, 1 - t); near(a.x, b.x); near(a.y, b.y); }
  const open: EditablePath = { nodes: [n(0, 0), n(10, 5), n(20, 0)], closed: false };
  assert.deepEqual(reverseDirection(open).path.nodes.map(x => x.x), [20, 10, 0]);
  // Só o contorno dos nós marcados.
  const two: EditablePath = { nodes: [n(0, 0), n(10, 0), n(20, 0), n(0, 10), n(10, 10), n(20, 10)], closed: false, contours: [{ start: 0, end: 3, closed: false }, { start: 3, end: 6, closed: false }] };
  assert.deepEqual(reverseDirection(two, [4]).path.nodes.map(x => x.x), [0, 10, 20, 20, 10, 0]);
});

test('Estender curva para fechar: mesmo contorno fecha com reta; contornos diferentes viram um', () => {
  const open: EditablePath = { nodes: [n(0, 0), n(100, 0), n(100, 100)], closed: false };
  const closed = extendToClose(open, 0, 2)!;
  assert.equal(closed.closed, true); assert.equal(closed.nodes.length, 3);
  assert.equal(extendToClose(open, 0, 1), null);
  const two: EditablePath = { nodes: [n(0, 0), n(10, 0), n(30, 0), n(40, 0)], closed: false, contours: [{ start: 0, end: 2, closed: false }, { start: 2, end: 4, closed: false }] };
  const joined = extendToClose(two, 1, 2)!;
  assert.equal(joined.contours, undefined); assert.deepEqual(joined.nodes.map(x => x.x), [0, 10, 30, 40]);
  const geometry = encodePath(joined); assert.ok(geometry);
});

test('Esticar e girar nós: só os marcados mudam, com as alças', () => {
  const p: EditablePath = { nodes: [n(0, 0, { outgoing: { x: 10, y: 0 } }), n(100, 0), n(100, 100), n(0, 100)], closed: true };
  const scaled = transformNodes(p, [0, 1], [2, 0, 0, 1, 0, 0]);
  assert.deepEqual(scaled.nodes[1], { ...p.nodes[1], x: 200 });
  assert.deepEqual(scaled.nodes[0].outgoing, { x: 20, y: 0 });
  assert.equal(scaled.nodes[2], p.nodes[2]);
  assert.deepEqual(nodesBounds(p, [1, 2]), { x: 100, y: 0, width: 0, height: 100 });
});

test('alças dos nós: escalar pelo canto oposto, esticar pelo lado, girar e inclinar pelo centro', () => {
  const box = { x: 0, y: 0, width: 100, height: 50 }, at = (m: number[], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  // Canto inf. dir. arrastado de (100,50) para (200,100): dobra a partir de (0,0).
  assert.deepEqual(at(nodeBoxMatrix(box, 4, 'scale', { x: 100, y: 50 }, { x: 200, y: 100 }), 100, 50), [200, 100]);
  assert.deepEqual(at(nodeBoxMatrix(box, 4, 'scale', { x: 100, y: 50 }, { x: 200, y: 100 }), 0, 0), [0, 0]);
  // Lado direito: só a largura; com centro, os dois lados se afastam.
  assert.deepEqual(at(nodeBoxMatrix(box, 3, 'scale', { x: 100, y: 25 }, { x: 150, y: 80 }), 100, 50), [150, 50]);
  assert.deepEqual(at(nodeBoxMatrix(box, 3, 'scale', { x: 100, y: 25 }, { x: 150, y: 25 }, true), 0, 0), [-50, 0]);
  // Girar 90° em volta do centro (50,25).
  const r = at(nodeBoxMatrix(box, 2, 'rotate', { x: 100, y: 25 }, { x: 50, y: 75 }), 100, 25); near(r[0], 50); near(r[1], 75);
  // Inclinar pelo topo: o topo anda 10 para a direita e a base 10 para a esquerda.
  const sk = nodeBoxMatrix(box, 1, 'rotate', { x: 50, y: 0 }, { x: 60, y: 0 });
  near(at(sk, 0, 0)[0], 10); near(at(sk, 0, 50)[0], -10);
});

test('Modo elástico: o nó arrastado anda inteiro e o mais longe, a metade', () => {
  const line: EditablePath = { nodes: [n(0, 0), n(50, 0), n(100, 0)], closed: false };
  const r = elasticMove(line, [0, 1, 2], 0, { x: 0, y: 10 });
  assert.deepEqual(r.nodes.map(x => x.y), [10, 7.5, 5]);
});

test('Bojo 100% num quadrado dá o círculo pelos cantos; negativo curva para dentro', () => {
  const r = bulgeSegments(square(), [0, 1, 2, 3], 100);
  const center = { x: 50, y: 50 }, radius = Math.hypot(50, 50);
  for (let s = 0; s < 4; s++) for (const t of [0.25, 0.5, 0.75]) { const p = pointOnSegment(r, s, t); near(Math.hypot(p.x - center.x, p.y - center.y), radius, radius * 0.003); }
  // Topo (0,0)→(100,0) curva para fora (para cima, y negativo); com −50% curva para dentro.
  assert.ok(pointOnSegment(bulgeSegments(square(), [1], 50), 0, 0.5).y < 0);
  assert.ok(pointOnSegment(bulgeSegments(square(), [1], -50), 0, 0.5).y > 0);
  // Mesmo resultado com o quadrado no sentido contrário (anti-horário na tela).
  const ccw: EditablePath = { nodes: [n(0, 0), n(0, 100), n(100, 100), n(100, 0)], closed: true };
  assert.ok(pointOnSegment(bulgeSegments(ccw, [0], 50), 3, 0.5).y < 0);
  // Os nós não saem do lugar e o resultado é gravável.
  assert.deepEqual(r.nodes.map(x => [x.x, x.y]), square().nodes.map(x => [x.x, x.y]));
  const object = { ...createPathObject(square().nodes, true, '#000'), ...encodePath(r)! };
  assert.equal(decodePath(object).nodes.length, 4);
});

test('Tab, Shift+Tab, Home e End percorrem os nós dando a volta', () => {
  const p = square();
  assert.equal(stepNode(p, 3, 'next'), 0); assert.equal(stepNode(p, 0, 'previous'), 3);
  assert.equal(stepNode(p, null, 'next'), 0); assert.equal(stepNode(p, 2, 'first'), 0); assert.equal(stepNode(p, 0, 'last'), 3);
});
