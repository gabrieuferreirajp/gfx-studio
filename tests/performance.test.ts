import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createObject, type VectorObject } from '../src/document/model.ts';
import { clipContents, selectionIds, selectionUnitCount } from '../src/geometry/objectTransforms.ts';
import { booleanSelectionError } from '../src/geometry/booleanSelection.ts';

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
