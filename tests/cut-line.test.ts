import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, createObject, type PathCommand, type VectorObject } from '../src/document/model.ts';
import { parseProject, serializeProject } from '../src/document/persistence.ts';
import { cutLineDefaults, cutLineError, cutLineObjects } from '../src/geometry/cutLine.ts';
import { MM } from '../src/geometry/offsetGeometry.ts';
import { boundsOf } from '../src/geometry/objectTransforms.ts';

const rect = (x: number, y: number, w: number, h: number): VectorObject => ({ ...createObject('rectangle', x, y, '#ff0000'), width: w, height: h });
const ellipse = (x: number, y: number, w: number, h: number): VectorObject => ({ ...createObject('ellipse', x, y, '#00ff00'), width: w, height: h });
const contours = (o: VectorObject) => (o.commands as PathCommand[]).filter(c => c.type === 'M').length;
const valid = (objects: VectorObject[]) => assert.doesNotThrow(() => parseProject(serializeProject({ ...createDocument(), objects })));

test('linha de corte: sangria de 3 mm em volta de um retângulo, cantos redondos, cor especial CutContour', () => {
  const r = rect(100, 100, 200, 100), [line] = cutLineObjects([r], [r.id], cutLineDefaults());
  const b = boundsOf([line]), d = 3 * MM;
  assert.ok(Math.abs(b.x - (100 - d)) < 0.5 && Math.abs(b.width - (200 + 2 * d)) < 0.5 && Math.abs(b.height - (100 + 2 * d)) < 0.5, JSON.stringify(b));
  assert.equal(line.fill, 'none');
  assert.equal(line.strokeSpot, 'CutContour');
  assert.deepEqual(line.strokeCmyk, [0, 100, 0, 0]);
  assert.equal(contours(line), 1);
  valid([r, line]);
});

test('linha de corte: peças sobrepostas ou próximas viram uma linha só; separadas ficam duas', () => {
  const a = rect(0, 0, 100, 100), b = rect(110, 0, 100, 100), far = rect(400, 0, 100, 100);
  const joined = cutLineObjects([a, b], [a.id, b.id], cutLineDefaults());
  assert.equal(joined.length, 1); assert.equal(contours(joined[0]), 1, 'o vão de 10 px fica dentro da sangria de 3 mm (~11 px)');
  const apart = cutLineObjects([a, far], [a.id, far.id], cutLineDefaults());
  assert.equal(apart.length, 1); assert.equal(contours(apart[0]), 2, 'duas ilhas num caminho só');
});

test('linha de corte: sem unir, cria uma linha por objeto', () => {
  const a = rect(0, 0, 100, 100), b = rect(50, 50, 100, 100);
  const lines = cutLineObjects([a, b], [a.id, b.id], { ...cutLineDefaults(), merge: false });
  assert.equal(lines.length, 2);
});

test('linha de corte: furo interno é mantido ou removido', () => {
  const frame: VectorObject = { ...rect(0, 0, 300, 300), id: 'frame' };
  const hole: VectorObject = { ...rect(100, 100, 100, 100), id: 'hole' };
  // Dois retângulos com a mesma regra: o menor fica dentro do maior (união), então não há furo; o furo vem de um caminho evenodd.
  const ring: VectorObject = { ...createObject('rectangle', 0, 0, '#000000'), id: 'ring', type: 'path', name: 'Anel', x: 0, y: 0, width: 300, height: 300, pathSize: { width: 300, height: 300 }, fillRule: 'evenodd',
    commands: [{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 300, y: 0 }, { type: 'L', x: 300, y: 300 }, { type: 'L', x: 0, y: 300 }, { type: 'Z' }, { type: 'M', x: 100, y: 100 }, { type: 'L', x: 200, y: 100 }, { type: 'L', x: 200, y: 200 }, { type: 'L', x: 100, y: 200 }, { type: 'Z' }] };
  void frame; void hole;
  const keep = cutLineObjects([ring], [ring.id], cutLineDefaults()), remove = cutLineObjects([ring], [ring.id], { ...cutLineDefaults(), holes: 'remove' });
  assert.equal(contours(keep[0]), 2, 'fora e furo');
  assert.equal(contours(remove[0]), 1, 'só o contorno de fora');
});

test('linha de corte: elipse mantém curvas lisas (poucos comandos)', () => {
  const e = ellipse(0, 0, 200, 120), [line] = cutLineObjects([e], [e.id], cutLineDefaults());
  assert.ok((line.commands as PathCommand[]).length <= 14, `comandos: ${(line.commands as PathCommand[]).length}`);
});

test('linha de corte: texto e seleção vazia dão mensagem clara', () => {
  const t = createObject('text', 0, 0, '#000000');
  assert.match(cutLineError([t], [t.id]) ?? '', /Ctrl\+Q/);
  assert.match(cutLineError([t], []) ?? '', /Selecione/);
  assert.throws(() => cutLineObjects([t], [t.id], cutLineDefaults()));
});

test('linha de corte: 300 objetos juntos calculam rápido', () => {
  const objs = Array.from({ length: 300 }, (_, i) => ellipse((i % 20) * 40, Math.floor(i / 20) * 40, 36, 36));
  const t = performance.now(), lines = cutLineObjects(objs, objs.map(o => o.id), cutLineDefaults()), ms = performance.now() - t;
  assert.ok(lines.length === 1 && ms < 3000, `${lines.length} linha(s) em ${ms.toFixed(0)} ms`);
});
