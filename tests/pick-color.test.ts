import test from 'node:test';
import assert from 'node:assert/strict';
import { colorAtPoint } from '../src/document/pickColor.ts';
import type { VectorObject } from '../src/document/model.ts';

const rect = (id: string, x: number, y: number, w: number, h: number, fill: string, extra: Partial<VectorObject> = {}): VectorObject => ({ id, type: 'rectangle', name: id, x, y, width: w, height: h, fill, ...extra });

test('Conta-gotas: pega a cor do conteúdo de um PowerClip, não a do quadro', async () => {
  const objects = [rect('f', 0, 0, 100, 100, '#0000ff'), rect('c', 20, 20, 40, 40, '#ff0000', { clipParent: 'f' })];
  assert.equal(await colorAtPoint(objects, ['f'], { x: 30, y: 30 }), '#ff0000');
});
test('Conta-gotas: fora do conteúdo, mas dentro do quadro, pega a cor do quadro', async () => {
  const objects = [rect('f', 0, 0, 100, 100, '#0000ff'), rect('c', 20, 20, 40, 40, '#ff0000', { clipParent: 'f' })];
  assert.equal(await colorAtPoint(objects, ['f'], { x: 90, y: 90 }), '#0000ff');
});
test('Conta-gotas: PowerClip aninhado e conteúdo mais alto vence', async () => {
  const objects = [rect('f', 0, 0, 100, 100, '#0000ff'), rect('a', 10, 10, 80, 80, '#00ff00', { clipParent: 'f' }), rect('b', 30, 30, 20, 20, '#ff00ff', { clipParent: 'a' })];
  assert.equal(await colorAtPoint(objects, ['f'], { x: 35, y: 35 }), '#ff00ff');
  assert.equal(await colorAtPoint(objects, ['f'], { x: 15, y: 15 }), '#00ff00');
});
test('Conta-gotas: objeto comum continua dando a própria cor e fundo vazio dá null', async () => {
  const objects = [rect('r', 0, 0, 50, 50, '#123456')];
  assert.equal(await colorAtPoint(objects, ['r'], { x: 10, y: 10 }), '#123456');
  assert.equal(await colorAtPoint(objects, [], { x: 10, y: 10 }), null);
});
