import test from 'node:test';
import assert from 'node:assert/strict';
import { dragGradient, mergeStops, reflectStops, reverseRecipe, snap45, splitStops, type GradientRecipe } from '../src/document/gradientStops.ts';

const recipe: GradientRecipe = { colors: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }], alphas: [{ offset: 0, opacity: 1 }, { offset: 0.5, opacity: 0 }, { offset: 1, opacity: 1 }] };

test('cores e opacidades separadas viram pontos nas posições de ambas', () => {
  const s = mergeStops(recipe);
  assert.deepEqual(s.map(x => x.offset), [0, 0.5, 1]);
  assert.equal(s[1].color, '#808080'); assert.equal(s[1].opacity, 0); assert.equal(s[0].opacity, undefined);
});
test('opacidade geral multiplica todos os pontos', () => {
  assert.deepEqual(mergeStops(recipe, 0.5).map(x => x.opacity), [0.5, 0, 0.5]);
});
test('separar de novo devolve a mesma aparência', () => {
  const back = mergeStops(splitStops(mergeStops(recipe)));
  assert.deepEqual(back, mergeStops(recipe));
});
test('opacidade uniforme vira só 2 pontos de opacidade', () => {
  assert.equal(splitStops([{ offset: 0, color: '#000000' }, { offset: 0.3, color: '#ff0000' }, { offset: 1, color: '#ffffff' }]).alphas.length, 2);
});
test('inverter troca as pontas', () => {
  assert.equal(reverseRecipe(recipe).colors[0].color, '#ffffff');
});
test('refletido espelha a partir do ponto inicial', () => {
  const g = dragGradient(recipe, 'reflected', false, 1, { x: 0.5, y: 0.5 }, { x: 1, y: 0.5 });
  assert.equal(g.type, 'linear'); assert.equal(g.x1, 0); assert.equal(g.x2, 1);
  const s = reflectStops([{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }]);
  assert.deepEqual(s.map(x => [x.offset, x.color]), [[0, '#ffffff'], [0.5, '#000000'], [1, '#ffffff']]);
});
test('radial usa o início como centro e o fim como raio', () => {
  const g = dragGradient(recipe, 'radial', false, 1, { x: 0.2, y: 0.3 }, { x: 0.6, y: 0.3 });
  assert.deepEqual([g.type, g.x1, g.y1, g.x2, g.y2], ['radial', 0.2, 0.3, 0.6, 0.3]);
});
test('Shift prende o ângulo em 45°', () => {
  const p = snap45({ x: 0, y: 0 }, { x: 10, y: 1 });
  assert.ok(Math.abs(p.y) < 1e-9 && Math.abs(p.x - Math.hypot(10, 1)) < 1e-9);
});
