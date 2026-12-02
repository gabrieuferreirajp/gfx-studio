import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createObject, type VectorObject } from '../src/document/model.ts';
import { clipContents, selectionIds, selectionUnitCount } from '../src/geometry/objectTransforms.ts';
import { booleanSelectionError } from '../src/geometry/booleanSelection.ts';
import { contentsByFrame, directContents } from '../src/geometry/powerClip.ts';
import { worldCommands, worldPathData } from '../src/geometry/worldGeometry.ts';
import { commandsToSvg } from '../src/geometry/pathGeometry.ts';
import { objectInside } from '../src/geometry/hitTest.ts';

const box = (id: string, extra: Partial<VectorObject> = {}): VectorObject => ({ ...createObject('rectangle', 0, 0, '#000'), id, width: 10, height: 10, ...extra });

test('clipContents com PowerClip aninhado: mesmo conjunto, seleção primeiro e conteúdo na ordem do documento', () => {
  // O conteúdo neto aparece ANTES do quadro filho na lista (exige mais de uma passada no método antigo).
  const objects = [box('neto', { clipParent: 'filho' }), box('quadro'), box('filho', { clipParent: 'quadro' }), box('solto'), box('outro', { clipParent: 'quadro' })];
  assert.deepEqual(clipContents(objects, ['quadro']), ['quadro', 'neto', 'filho', 'outro']);
  assert.deepEqual(clipContents(objects, ['solto', 'solto']), ['solto']);
  // Quadro destravado: o conteúdo não acompanha.
  const unlocked = objects.map(o => o.id === 'filho' ? { ...o, clipUnlocked: true } : o);
  assert.deepEqual(clipContents(unlocked, ['quadro']), ['quadro', 'filho', 'outro']);
  // Ciclo inválido não trava.
  assert.deepEqual(clipContents([box('a', { clipParent: 'b' }), box('b', { clipParent: 'a' })], ['a']).sort(), ['a', 'b']);
});

test('selectionUnitCount conta as mesmas unidades que selectionIds', () => {
  const objects = [box('q'), box('c', { clipParent: 'q' }), box('g1', { groupPath: ['G'] }), box('g2', { groupPath: ['G', 'H'] }), box('s')];
  const ids = objects.map(o => o.id);
  assert.equal(selectionUnitCount(objects, ids), new Set(ids.map(id => selectionIds(objects, id)[0])).size);
  assert.equal(selectionUnitCount(objects, ids), 3);
  assert.equal(selectionUnitCount(objects, ['c', 'q']), 1);
  assert.equal(selectionUnitCount(objects, ['nao-existe']), 0);
});

test('seleção com milhares de objetos é calculada em tempo linear', () => {
  const objects = Array.from({ length: 5000 }, (_, i) => box('o' + i, i % 2 ? { clipParent: 'o' + (i - 1) } : {}));
  const ids = objects.map(o => o.id), t = performance.now();
  assert.equal(clipContents(objects, ids.filter((_, i) => i % 2 === 0)).length, 5000);
  assert.equal(selectionUnitCount(objects, ids), 2500);
  assert.ok(booleanSelectionError(objects, ids));
  assert.ok(performance.now() - t < 500, 'deveria levar bem menos de meio segundo');
});

test('contentsByFrame devolve o mesmo conteúdo direto que directContents', () => {
  const objects = [box('q'), box('a', { clipParent: 'q' }), box('r'), box('b', { clipParent: 'q' }), box('c', { clipParent: 'r' })];
  const map = contentsByFrame(objects);
  for (const id of ['q', 'r', 'a']) assert.deepEqual(map.get(id) ?? [], directContents(objects, id));
});

test('geometria guardada por objeto: mesma string e mesmo acerto de clique', () => {
  const a = box('a', { width: 100, height: 50, transform: [1, 0, 0, 1, 10, 20] }), e: VectorObject = { ...box('e', { width: 40, height: 40 }), type: 'ellipse' };
  assert.equal(worldPathData(a), commandsToSvg(worldCommands(a)));
  assert.equal(worldPathData(a), worldPathData(a));
  // Objeto novo (imutável) gera geometria nova.
  const moved: VectorObject = { ...a, transform: [1, 0, 0, 1, 500, 20] };
  assert.notEqual(worldPathData(moved), worldPathData(a));
  const objects = [a, e];
  assert.equal(objectInside(objects, { x: 50, y: 40 }, () => false)?.id, 'a');
  assert.equal(objectInside(objects, { x: 20, y: 20 }, () => false)?.id, 'e');
  assert.equal(objectInside(objects, { x: 1, y: 1 }, () => false), null, 'fora do círculo, dentro da caixa');
  assert.equal(objectInside(objects, { x: 300, y: 300 }, () => false), null);
});
