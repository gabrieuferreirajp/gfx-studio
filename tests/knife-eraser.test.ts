import { test } from 'node:test';
import assert from 'node:assert/strict';
import paper from 'paper';
import { KNIFE_HAIR, performCut, simplifyPolyline } from '../src/geometry/cutGeometry.ts';
import { worldCommands } from '../src/geometry/worldGeometry.ts';
import { createObject, type VectorObject } from '../src/document/model.ts';
import { commandsToSvg, createPathObject } from '../src/geometry/pathGeometry.ts';
import { splitContours } from '../src/geometry/compoundPaths.ts';
import { cropWorld } from '../src/bitmap/imageCrop.ts';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const rect = (x: number, y: number, w: number, h: number): VectorObject => ({ ...createObject('rectangle', x, y, '#3366cc', '#000000'), width: w, height: h });
function area(o: VectorObject) {
  const s = new paper.PaperScope(); s.setup(new s.Size(1, 1));
  const p = new s.CompoundPath({ pathData: commandsToSvg(o.type === 'image' ? cropWorld(o) : worldCommands(o)), insert: false }); p.fillRule = 'evenodd';
  const value = Math.abs(p.area); s.project.remove(); return value;
}
const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b} (±${eps})`);
const total = (objects: VectorObject[]) => objects.reduce((s, o) => s + area(o), 0);

test('RDP tira os pontos tremidos perto da reta e mantém os cantos', () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 0.5 }, { x: 20, y: -0.4 }, { x: 30, y: 0 }, { x: 30, y: 30 }];
  assert.deepEqual(simplifyPolyline(pts, 1), [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }]);
});

test('faca de 2 pontos: Espaço tira a largura, Dividir tira uma fresta e Manter como um objeto junta as peças', () => {
  const square = rect(0, 0, 100, 100);
  const gap = performCut([square], [square.id], 'knife', { knife: { a: { x: 50, y: -10 }, b: { x: 50, y: 110 }, gap: 10 } });
  assert.equal(gap.objects.length, 2); near(total(gap.objects), 9000, 0.5);
  const split = performCut([square], [square.id], 'knife', { knife: { a: { x: 50, y: 10 }, b: { x: 50, y: 20 }, gap: KNIFE_HAIR } });
  // A reta segue além das pontas: corta o quadrado inteiro mesmo arrastada só no meio.
  assert.equal(split.objects.length, 2); near(total(split.objects), 10000 - 100 * KNIFE_HAIR, 0.01);
  const one = performCut([square], [square.id], 'knife', { knife: { a: { x: 50, y: -10 }, b: { x: 50, y: 110 }, gap: 10, keepOne: true } });
  assert.equal(one.objects.length, 1); assert.equal(splitContours(one.objects[0].commands!).length, 2);
});

test('faca: cada peça separada vira um objeto (U cortado ao meio dá 3 peças)', () => {
  const u = createPathObject([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 70 }, { x: 70, y: 70 }, { x: 70, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], true, '#000000');
  const cut = performCut([u], [u.id], 'knife', { knife: { a: { x: -10, y: 35 }, b: { x: 110, y: 35 } } });
  assert.equal(cut.objects.length, 3); near(total(cut.objects), area(u), 0.5);
});

test('faca à mão livre segue o traço; se não atravessa, nada muda', () => {
  const square = rect(0, 0, 100, 100);
  const zigzag = [{ x: -10, y: 50 }, { x: 20, y: 20 }, { x: 50, y: 80 }, { x: 80, y: 20 }, { x: 110, y: 50 }];
  const cut = performCut([square], [square.id], 'knife', { knife: { a: zigzag[0], b: zigzag.at(-1)!, points: zigzag, gap: KNIFE_HAIR } });
  // Só some a fresta de 0,01 mm ao longo do traço (≈ 190 de comprimento dentro do quadrado).
  assert.equal(cut.objects.length, 2); near(total(cut.objects), 10000 - 190 * KNIFE_HAIR, 2);
  // Peça de baixo: área abaixo do zigue-zague (maior que a metade).
  assert.ok(Math.max(...cut.objects.map(area)) > 5000);
  const partial = [{ x: -10, y: 50 }, { x: 40, y: 50 }];
  assert.throws(() => performCut([square], [square.id], 'knife', { knife: { a: partial[0], b: partial[1], points: partial } }));
});

test('faca em bitmap: cada peça é a imagem inteira com o próprio recorte', () => {
  const image: VectorObject = { id: 'img', type: 'image', name: 'foto', x: 0, y: 0, width: 200, height: 100, fill: 'none', src: png };
  const cut = performCut([image], [image.id], 'knife', { knife: { a: { x: 50, y: -10 }, b: { x: 50, y: 110 } } });
  assert.equal(cut.objects.length, 2);
  assert.ok(cut.objects.every(o => o.type === 'image' && o.src === png && o.crop));
  assert.equal(cut.objects[0].id, 'img'); assert.notEqual(cut.objects[1].id, 'img');
  near(area(cut.objects[0]) + area(cut.objects[1]), 20000, 0.5);
});

test('borracha: traço tremido deixa borda lisa com poucos nós', () => {
  const square = rect(0, 0, 400, 400);
  // Traço horizontal com tremida de até 1,5 unidade (≈ mão no mouse), 400 pontos.
  const shaky = Array.from({ length: 400 }, (_, i) => ({ x: -20 + i * 1.1, y: 200 + Math.sin(i * 1.7) * 1.5 + Math.sin(i * 0.05) * 20 }));
  const erased = performCut([square], [square.id], 'erase', { erase: { points: shaky, radius: 12, tolerance: 2 } });
  const commands = erased.objects.flatMap(o => o.commands!);
  assert.ok(commands.length < 80, `${commands.length} comandos`);
  assert.equal(erased.objects.length, 1); assert.equal(splitContours(erased.objects[0].commands!).length, 2);
  // Faixa de 24 de largura ao longo da onda (sem a tremida) dentro do quadrado.
  let length = 0; for (let x = 0; x < 400; x += 0.5) { const y = (u: number) => 20 * Math.sin((u + 20) / 1.1 * 0.05); length += Math.hypot(0.5, y(x + 0.5) - y(x)); }
  near(total(erased.objects), 160000 - 24 * length, 600);
});

test('borracha: ponta quadrada, clique apaga um ponto e a reta continua exata', () => {
  const square = rect(0, 0, 100, 100);
  const straight = performCut([square], [square.id], 'erase', { erase: { points: [{ x: 50, y: -20 }, { x: 50, y: 120 }], radius: 5, nib: 'square' } });
  near(total(straight.objects), 9000, 0.5);
  const dot = performCut([square], [square.id], 'erase', { erase: { points: [{ x: 50, y: 50 }], radius: 5 } });
  near(total(dot.objects), 10000 - Math.PI * 25, 0.5);
  const squareDot = performCut([square], [square.id], 'erase', { erase: { points: [{ x: 50, y: 50 }], radius: 5, nib: 'square' } });
  near(total(squareDot.objects), 9900, 0.01);
});
