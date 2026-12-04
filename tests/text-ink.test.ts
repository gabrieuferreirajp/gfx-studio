import test from 'node:test';
import assert from 'node:assert/strict';
import { createObject, type VectorObject } from '../src/document/model.ts';
import { approximateMeasure, createText, defaultTextStyle, fontPx, lineHeight, updateText } from '../src/text/textLayout.ts';
import { alignObjects, boundsOf } from '../src/geometry/objectTransforms.ts';
import { inkBox } from '../src/text/textInk.ts';

const text = (value: string, x = 100, y = 100, style = defaultTextStyle): VectorObject => updateText(createText(x, y, '#000000', style, approximateMeasure), { text: value }, approximateMeasure);
const rect = (x: number, y: number, w: number, h: number): VectorObject => ({ ...createObject('rectangle', x, y, '#f00'), id: 'r', width: w, height: h });

test('texto artístico: a caixa é a das letras (topo das maiúsculas, sem a folga da linha)', () => {
  const t = text('PESO'), px = fontPx(t), b = boundsOf([t]);
  assert.ok(b.height < px * 1.2 * 0.7, `altura ${b.height} deve ser bem menor que a linha ${px * 1.2}`);
  assert.ok(Math.abs(b.height - px * 0.72) < 0.01, 'sem letras que descem: altura da maiúscula');
  assert.ok(b.y > t.y, 'o topo desce da caixa de layout até o topo das letras');
});

test('texto artístico: letras que descem (g, p, y) aumentam só o que precisa', () => {
  const sem = boundsOf([text('PESO')]), com = boundsOf([text('PESO gpy')]), px = fontPx(text('A'));
  assert.ok(Math.abs(com.height - sem.height - px * 0.21) < 0.01);
});

test('texto artístico: várias linhas somam a altura da linha menos a folga', () => {
  const t = text('PESO\nKG'), px = fontPx(t), b = boundsOf([t]);
  assert.ok(Math.abs(b.height - (lineHeight(t) + px * 0.72)) < 0.01, `altura ${b.height}`);
});

test('texto de parágrafo continua com a caixa do quadro', () => {
  const p = { ...text('PESO'), paragraph: true, width: 300, height: 120 } as VectorObject;
  const b = boundsOf([p]);
  assert.ok(Math.abs(b.width - 300) < 1e-6 && Math.abs(b.height - 120) < 1e-6, `quadro ${b.width} x ${b.height}`);
});

test('texto sem letras visíveis usa a caixa de layout (nada some)', () => {
  const t = text('   ');
  assert.equal(inkBox(t), null);
  assert.ok(boundsOf([t]).width > 0);
});

test('alinhar o texto com uma forma pelo centro usa a caixa justa (o centro das letras fica no centro da forma)', () => {
  const t = text('PESO'), r = rect(300, 300, 200, 100);
  const out = alignObjects([t, r], [t.id, r.id], 'center', undefined, r.id), tb = boundsOf([out.find(o => o.id === t.id)!]);
  assert.ok(Math.abs(tb.x + tb.width / 2 - 400) < 0.01, 'centro horizontal');
  const vertical = alignObjects([t, r], [t.id, r.id], 'middle', undefined, r.id), vb = boundsOf([vertical.find(o => o.id === t.id)!]);
  assert.ok(Math.abs(vb.y + vb.height / 2 - 350) < 0.01, 'centro vertical: ' + (vb.y + vb.height / 2));
});
