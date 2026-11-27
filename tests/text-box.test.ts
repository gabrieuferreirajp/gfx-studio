import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approximateMeasure, createText, defaultTextStyle, fontPx, lineHeight, updateText } from '../src/text/textLayout.ts';

test('linha vazia no fim (texto do CorelDRAW) não aumenta a caixa; espaçamento menor encolhe a caixa', () => {
  const base = createText(0, 0, '#000000', { ...defaultTextStyle, textAlign: 'center' }, approximateMeasure);
  const clean = updateText(base, { text: 'DISJUNTOR\nGERAL' }, approximateMeasure);
  const trailing = updateText(base, { text: 'DISJUNTOR\nGERAL\n' }, approximateMeasure);
  assert.equal(trailing.height, clean.height, 'mesma altura com ou sem a linha vazia');
  assert.ok(Math.abs(clean.height - (fontPx(clean) * 1.2 + lineHeight(clean))) < 1e-9);
  const tight = updateText(trailing, { lineSpacing: 0.7 }, approximateMeasure);
  assert.ok(tight.height < trailing.height, 'entrelinha menor, caixa menor');
  const narrow = updateText(trailing, { letterSpacing: -50 }, approximateMeasure);
  assert.ok(narrow.width < trailing.width, 'letras mais juntas, caixa mais estreita');
  assert.ok(Math.abs(narrow.x + narrow.width / 2 - (trailing.x + trailing.width / 2)) < 1e-9, 'centralizado continua no mesmo centro');
});
