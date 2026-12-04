import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, createObject, type VectorObject } from '../src/document/model.ts';
import { hasSelectionGroup, invertSelection, recallSelectionGroup, selectSimilar, similarProblem, storeSelectionGroup } from '../src/document/selectionTools.ts';

const rect = (id: string, fill: string, extra: Partial<VectorObject> = {}): VectorObject => ({ ...createObject('rectangle', 0, 0, fill), id, ...extra });
const text = (id: string, family: string, size: number, extra: Partial<VectorObject> = {}): VectorObject => ({ ...createObject('text', 0, 0, '#000000'), id, fontFamily: family, fontSize: size, ...extra });
const doc = (objects: VectorObject[]) => ({ ...createDocument(), objects });

test('selecionar iguais: mesmo preenchimento (sem diferenciar maiúsculas) e só o que dá para clicar', () => {
  const d = doc([rect('a', '#FF0000'), rect('b', '#ff0000'), rect('c', '#00ff00'), rect('d', '#ff0000', { locked: true }), rect('e', '#ff0000', { hidden: true }), rect('f', '#ff0000', { clipParent: 'a' })]);
  assert.deepEqual(selectSimilar(d, ['a'], 'fill'), ['a', 'b']);
});

test('selecionar iguais: contorno e cor especial contam', () => {
  const d = doc([rect('a', '#fff', { stroke: '#ff00ff', strokeSpot: 'CutContour' }), rect('b', '#000', { stroke: '#ff00ff', strokeSpot: 'CutContour' }), rect('c', '#000', { stroke: '#ff00ff' })]);
  assert.deepEqual(selectSimilar(d, ['a'], 'outline'), ['a', 'b']);
});

test('selecionar iguais: tipo de objeto e várias origens somam', () => {
  const d = doc([rect('a', '#111'), { ...createObject('ellipse', 0, 0, '#222'), id: 'b' }, rect('c', '#333'), text('t', 'Arial', 12)]);
  assert.deepEqual(selectSimilar(d, ['a'], 'type'), ['a', 'c']);
  assert.deepEqual(selectSimilar(d, ['a', 'b'], 'type'), ['a', 'b', 'c']);
});

test('selecionar iguais: texto pela fonte e pelo tamanho (negrito e itálico também)', () => {
  const d = doc([text('a', 'Arial', 12), text('b', 'arial', 12), text('c', 'Arial', 14), text('d', 'Arial', 12, { bold: true }), rect('r', '#000')]);
  assert.deepEqual(selectSimilar(d, ['a'], 'font'), ['a', 'b']);
});

test('selecionar iguais: avisos quando não dá', () => {
  const d = doc([rect('a', '#111'), { ...createObject('rectangle', 0, 0, '#111'), id: 'img', type: 'image' } as VectorObject]);
  assert.match(similarProblem(d, [], 'fill') ?? '', /Selecione um objeto/);
  assert.match(similarProblem(d, ['a'], 'font') ?? '', /texto/);
  assert.match(similarProblem(d, ['img'], 'fill') ?? '', /bitmaps/);
  assert.equal(similarProblem(d, ['a'], 'fill'), null);
});

test('inverter seleção: troca selecionados e não selecionados, ignorando bloqueados e ocultos', () => {
  const d = doc([rect('a', '#111'), rect('b', '#222'), rect('c', '#333', { locked: true }), rect('d', '#444', { hidden: true }), rect('e', '#555')]);
  assert.deepEqual(invertSelection(d, ['a']), ['b', 'e']);
  assert.deepEqual(invertSelection(d, []), ['a', 'b', 'e']);
});

test('grupos de seleção: guarda por documento e devolve só o que ainda existe', () => {
  const d = doc([rect('a', '#111'), rect('b', '#222')]);
  assert.equal(hasSelectionGroup(d.id, 3), false);
  storeSelectionGroup(d.id, 3, ['a', 'b', 'sumiu']);
  assert.equal(hasSelectionGroup(d.id, 3), true);
  assert.deepEqual(recallSelectionGroup(d, 3), ['a', 'b']);
  assert.deepEqual(recallSelectionGroup(doc([rect('b', '#222')]), 3), [], 'outro documento não enxerga o grupo');
  const smaller = { ...d, objects: [d.objects[1]] };
  assert.deepEqual(recallSelectionGroup(smaller, 3), ['b']);
});
