import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from '../src/document/model.ts';
import { parseProject, serializeProject } from '../src/document/persistence.ts';
import { applyTextCase, approximateMeasure, createText, defaultTextStyle, lineLayout, updateText } from '../src/text/textLayout.ts';

test('caixa das letras: alta, baixa, iniciais e frase, sem perder o texto digitado', () => {
  assert.equal(applyTextCase('ação rápida ÉPICA', 'upper'), 'AÇÃO RÁPIDA ÉPICA');
  assert.equal(applyTextCase('AÇÃO Rápida', 'lower'), 'ação rápida');
  assert.equal(applyTextCase('olá, MUNDO das-cores 2026', 'title'), 'Olá, Mundo Das-cores 2026');
  assert.equal(applyTextCase('primeira FRASE. segunda aqui!\nterceira', 'sentence'), 'Primeira frase. Segunda aqui!\nTerceira');
  assert.equal(applyTextCase('Sem Mudança', undefined), 'Sem Mudança');
});

test('caixa alta muda o desenho e a largura; voltar ao original restaura', () => {
  const base = createText(10, 10, '#000000', defaultTextStyle, approximateMeasure), typed = updateText(base, { text: 'texto pequeno' }, approximateMeasure);
  const upper = updateText(typed, { textCase: 'upper' }, approximateMeasure);
  assert.equal(upper.text, 'texto pequeno', 'o conteúdo digitado não muda');
  assert.equal(lineLayout(upper, approximateMeasure)[0].line, 'TEXTO PEQUENO');
  const back = updateText(upper, { textCase: null }, approximateMeasure);
  assert.equal(back.textCase, undefined);
  assert.equal(lineLayout(back, approximateMeasure)[0].line, 'texto pequeno');
  const saved = parseProject(serializeProject({ ...createDocument(), objects: [upper] })).objects[0];
  assert.equal(saved.textCase, 'upper');
  assert.throws(() => parseProject(JSON.stringify({ ...createDocument(), objects: [{ ...upper, textCase: 'gritando' }] })), /Caixa/);
});
