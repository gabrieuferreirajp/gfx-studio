import test from 'node:test';
import assert from 'node:assert/strict';
import { performOutline, dashLines } from '../src/geometry/outlineGeometry.ts';
import { flatten } from '../src/io/exporters.ts';
import { worldCommands } from '../src/geometry/worldGeometry.ts';
import type { VectorObject } from '../src/document/model.ts';

const path = (commands: VectorObject['commands'], extra: Partial<VectorObject> = {}): VectorObject => {
  const xs = commands!.flatMap(c => c.type === 'Z' ? [] : [c.x]), ys = commands!.flatMap(c => c.type === 'Z' ? [] : [c.y]);
  const x = Math.min(...xs), y = Math.min(...ys), width = Math.max(...xs) - x || 1, height = Math.max(...ys) - y || 1;
  return { id: crypto.randomUUID(), type: 'path', name: 'Curva', x, y, width, height, pathSize: { width, height }, commands: commands!.map(c => c.type === 'Z' ? c : c.type === 'C' ? { ...c, x: c.x - x, y: c.y - y, x1: c.x1 - x, y1: c.y1 - y, x2: c.x2 - x, y2: c.y2 - y } : { ...c, x: c.x - x, y: c.y - y }), fill: 'none', stroke: '#000000', strokeWidth: 10, ...extra } as VectorObject;
};
const near = (a: number, b: number, tol = 0.2) => Math.abs(a - b) <= tol;
/** Caixa real da forma (pela curva, não pelos pontos de controle). */
const boundsOf = (list: VectorObject[]) => { const pts = flatten(worldCommands(list[0])).flatMap(c => c.points), xs = pts.map(p => p.x), ys = pts.map(p => p.y); return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }; };
const box = (o: VectorObject) => boundsOf([performOutline([o], [o.id]).objects.at(-1)!]);

test('ponta reta (padrão do Corel): a forma termina exatamente no fim da linha', () => {
  const b = box(path([{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 100, y: 0 }]));
  assert.ok(near(b.x, 0) && near(b.width, 100) && near(b.y, -5) && near(b.height, 10), JSON.stringify(b));
});
test('ponta quadrada passa meia largura do fim; redonda também', () => {
  const sq = box(path([{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 100, y: 0 }], { strokeCap: 'square' }));
  assert.ok(near(sq.x, -5) && near(sq.width, 110), JSON.stringify(sq));
  const rd = box(path([{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 100, y: 0 }], { strokeCap: 'round' }));
  assert.ok(near(rd.x, -5) && near(rd.width, 110), JSON.stringify(rd));
});
test('curva com ponta reta mantém a largura até o fim (não afina)', () => {
  const o = path([{ type: 'M', x: 0, y: 100 }, { type: 'C', x1: 30, y1: 0, x2: 70, y2: 0, x: 100, y: 100 }]);
  const out = performOutline([o], [o.id]).objects.at(-1)!, b = boundsOf([out]);
  // Pontas verticais em x=0 e x=100: com 10 de largura, a forma vai de cerca de -4,x a 104,x na horizontal.
  assert.ok(b.x < -3 && b.x + b.width > 103, JSON.stringify(b));
  assert.ok(near(b.y + b.height, 100 + 5 * Math.cos(Math.atan2(100, 30)) / 1, 3), JSON.stringify(b));
});
test('canto em esquadria fica pontudo; arredondado não', () => {
  const corner = [{ type: 'M' as const, x: 0, y: 100 }, { type: 'L' as const, x: 0, y: 0 }, { type: 'L' as const, x: 100, y: 0 }];
  const miter = box(path(corner)), round = box(path(corner, { strokeJoin: 'round' }));
  assert.ok(near(miter.x, -5) && near(miter.y, -5), JSON.stringify(miter));
  assert.ok(near(round.x, -5) && near(round.y, -5), JSON.stringify(round));
});
test('tracejado vira traços separados', () => {
  const lines = dashLines([{ pts: [{ x: 0, y: 0 }, { x: 100, y: 0 }], sharp: [false, false], closed: false }], [10, 10]);
  assert.equal(lines.length, 5);
  const o = path([{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 100, y: 0 }], { strokeWidth: 2, strokeDash: [5, 5] });
  const out = performOutline([o], [o.id]).objects.at(-1)!;
  assert.equal(out.commands!.filter(c => c.type === 'M').length, 5);
});
test('contorno por fora fica todo do lado de fora da forma', () => {
  const sq = path([{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 100, y: 0 }, { type: 'L', x: 100, y: 100 }, { type: 'L', x: 0, y: 100 }, { type: 'Z' }], { strokePosition: 'outside' });
  const b = box(sq);
  assert.ok(near(b.x, -10) && near(b.width, 120), JSON.stringify(b));
});
test('curva com ponta redonda e um só canto vivo não some ao converter', () => {
  // Caso real: o contorno do traço tinha uma única emenda e o ajuste de curvas o reduzia a um ponto.
  const o = path([{ type: 'M', x: 118.1, y: 141.36 }, { type: 'C', x1: 0.12, y1: 169.2, x2: 101.8, y2: 108.48, x: 73.2, y: 113.63 }], { strokeWidth: 7.5, strokeCap: 'round', strokeJoin: 'miter' });
  const b = box(o);
  assert.ok(b.width > 40 && b.height > 20, JSON.stringify(b));
});
