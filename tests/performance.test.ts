import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, createObject, type VectorObject } from '../src/document/model.ts';
import { createHistory, fingerprint, historyReducer as reduce, isDirty, sameDocument } from '../src/state/history.ts';
import { clipContents, selectedRoots, selectionIds, selectionUnitCount, selectionUnits } from '../src/geometry/objectTransforms.ts';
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

test('selectionUnits e selectedRoots dão o mesmo resultado que selectionIds e o filtro antigo', () => {
  const objects = [box('q', { groupPath: ['G'] }), box('c', { clipParent: 'q' }), box('g1', { groupPath: ['G'] }), box('s'), box('d', { clipParent: 'c' }), box('u', { clipUnlocked: true }), box('uc', { clipParent: 'u' })];
  const units = selectionUnits(objects);
  for (const o of objects) assert.deepEqual(units.unit(o.id), selectionIds(objects, o.id), o.id);
  assert.deepEqual(units.unit('nada'), []);
  for (const ids of [['q', 'c'], ['c', 'd', 's'], ['u', 'uc'], []]) {
    assert.deepEqual(units.contents(ids), clipContents(objects, ids));
    assert.deepEqual(selectedRoots(objects, ids), objects.filter(o => ids.includes(o.id) && (!o.clipParent || !ids.includes(o.clipParent))));
  }
});

test('seleção com milhares de objetos é calculada em tempo linear', () => {
  const objects = Array.from({ length: 5000 }, (_, i) => box('o' + i, i % 2 ? { clipParent: 'o' + (i - 1) } : {}));
  const ids = objects.map(o => o.id), t = performance.now();
  assert.equal(clipContents(objects, ids.filter((_, i) => i % 2 === 0)).length, 5000);
  assert.equal(selectionUnitCount(objects, ids), 2500);
  assert.ok(booleanSelectionError(objects, ids));
  assert.ok(performance.now() - t < 500, 'deveria levar bem menos de meio segundo');
});

test('histórico compara por conteúdo sem impressão digital: gesto sem efeito não cria etapa', () => {
  const a = box('a'), b = box('b');
  let state = createHistory({ ...createDocument(), objects: [a, b] });
  // Mesmo conteúdo com objetos novos (referências diferentes) não é alteração.
  state = reduce(state, { type: 'begin' });
  state = reduce(state, { type: 'edit', action: { type: 'update', id: 'a', patch: { x: 5 } } });
  state = reduce(state, { type: 'edit', action: { type: 'update', id: 'a', patch: { x: 0 } } });
  state = reduce(state, { type: 'commit' });
  assert.equal(state.past.length, 0);
  assert.equal(isDirty(state), false);
  state = reduce(state, { type: 'edit', action: { type: 'set-objects', objects: [{ ...a }, { ...b }] } });
  assert.equal(state.past.length, 0, 'cópia idêntica não entra no Desfazer');
  state = reduce(state, { type: 'edit', action: { type: 'update', id: 'b', patch: { fill: '#ff0000' } } });
  assert.equal(state.past.length, 1);
  assert.equal(isDirty(state), true);
  state = reduce(state, { type: 'saved', snapshot: state.present });
  assert.equal(isDirty(state), false);
  state = reduce(state, { type: 'undo' });
  assert.equal(isDirty(state), true);
  state = reduce(state, { type: 'redo' });
  assert.equal(isDirty(state), false);
  // Documento recuperado de backup: sempre alterado até ser salvo.
  state = reduce(state, { type: 'saved', snapshot: null });
  assert.equal(isDirty(state), true);
  // Impressão digital antiga (texto) continua aceita.
  state = reduce(state, { type: 'saved', snapshot: fingerprint(state.present) });
  assert.equal(isDirty(state), false);
});

test('sameDocument segue o critério da impressão digital', () => {
  const doc = { ...createDocument(), objects: [box('a')] };
  assert.equal(sameDocument(doc, { ...doc }), true);
  assert.equal(sameDocument(doc, { ...doc, name: 'Outro' }), false);
  assert.equal(sameDocument(doc, { ...doc, objects: [{ ...doc.objects[0], x: 1 }] }), false);
  assert.equal(sameDocument(doc, { ...doc, objects: [] }), false);
  assert.equal(sameDocument(doc, { ...doc, guides: undefined }), fingerprint(doc) === fingerprint({ ...doc, guides: undefined }));
  // Páginas: trocar a página ativa não altera o conteúdo.
  const paged = { ...doc, pages: [{ id: 'p1', name: 'Um', objects: [] }, { id: 'p2', name: 'Dois', objects: [box('b')] }], page: 0 };
  const other = { ...paged, objects: paged.pages[1].objects, pages: [{ ...paged.pages[0], objects: doc.objects }, { ...paged.pages[1], objects: [] }], page: 1 };
  assert.equal(fingerprint(paged), fingerprint(other));
  assert.equal(sameDocument(paged, other), true);
  assert.equal(sameDocument(paged, { ...other, pages: [other.pages[0], { ...other.pages[1], name: 'Três' }] }), false);
});

test('edição de um objeto em documento grande não serializa o documento inteiro', () => {
  const objects = Array.from({ length: 3000 }, (_, i) => ({ ...box('o' + i), commands: undefined, name: 'x'.repeat(2000) }));
  let state = createHistory({ ...createDocument(), objects });
  const t = performance.now();
  for (let i = 0; i < 50; i++) state = reduce(state, { type: 'edit', action: { type: 'update', id: 'o7', patch: { x: i + 1 } } });
  for (let i = 0; i < 50; i++) isDirty(state);
  assert.equal(state.past.length, 50);
  assert.ok(performance.now() - t < 1000, `50 edições levaram ${Math.round(performance.now() - t)} ms`);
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
