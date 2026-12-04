import test from 'node:test';
import assert from 'node:assert/strict';
import { createObject, insertBehind, type VectorObject } from '../src/document/model.ts';

const rect = (id: string, layer?: string): VectorObject => ({ ...createObject('rectangle', 0, 0, '#111'), id, ...(layer ? { layer } : {}) });
const ids = (list: VectorObject[]) => list.map(o => o.id);

test('desenhar atrás: entra logo atrás do primeiro objeto selecionado', () => {
  const base = [rect('a'), rect('b'), rect('c')];
  assert.deepEqual(ids(insertBehind(base, [rect('novo')], ['b'])), ['a', 'novo', 'b', 'c']);
  assert.deepEqual(ids(insertBehind(base, [rect('novo')], ['c', 'a'])), ['novo', 'a', 'b', 'c'], 'o mais ao fundo dos selecionados');
});

test('desenhar atrás: sem seleção vai para o fundo da camada', () => {
  const base = [rect('a', 'L1'), rect('b', 'L1'), rect('c', 'L2'), rect('d', 'L2')];
  assert.deepEqual(ids(insertBehind(base, [rect('x', 'L2')], [])), ['a', 'b', 'x', 'c', 'd']);
  assert.deepEqual(ids(insertBehind(base, [rect('y')], [])), ['y', 'a', 'b', 'c', 'd'], 'sem camada: fundo de tudo');
  assert.deepEqual(ids(insertBehind([], [rect('z')], [])), ['z']);
});

test('desenhar atrás: vários objetos novos e seleção que não existe mais', () => {
  const base = [rect('a'), rect('b')];
  assert.deepEqual(ids(insertBehind(base, [rect('n1'), rect('n2')], ['b'])), ['a', 'n1', 'n2', 'b']);
  assert.deepEqual(ids(insertBehind(base, [rect('n')], ['sumiu'])), ['n', 'a', 'b']);
  assert.equal(base.length, 2, 'a lista original não muda');
});
