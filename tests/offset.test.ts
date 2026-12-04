import test from 'node:test';
import assert from 'node:assert/strict';
import type { PathCommand } from '../src/document/model.ts';
import { MM, commandsRegion, offsetCommands, offsetRegion, regionIslands, ringArea, ringsToCommands, strokeRegion, flattenCommands } from '../src/geometry/offsetGeometry.ts';

const rect = (x: number, y: number, w: number, h: number): PathCommand[] => [{ type: 'M', x, y }, { type: 'L', x: x + w, y }, { type: 'L', x: x + w, y: y + h }, { type: 'L', x, y: y + h }, { type: 'Z' }];
const K = 0.5522847498;
const circle = (cx: number, cy: number, r: number): PathCommand[] => [
  { type: 'M', x: cx + r, y: cy },
  { type: 'C', x1: cx + r, y1: cy + K * r, x2: cx + K * r, y2: cy + r, x: cx, y: cy + r },
  { type: 'C', x1: cx - K * r, y1: cy + r, x2: cx - r, y2: cy + K * r, x: cx - r, y: cy },
  { type: 'C', x1: cx - r, y1: cy - K * r, x2: cx - K * r, y2: cy - r, x: cx, y: cy - r },
  { type: 'C', x1: cx + K * r, y1: cy - r, x2: cx + r, y2: cy - K * r, x: cx + r, y: cy },
  { type: 'Z' }];
/** Área da região (positivo = material) dos comandos, pelo mesmo achatamento do motor. */
const area = (commands: PathCommand[]) => commandsRegion(commands).reduce((s, r) => s + ringArea(r.pts), 0);
const near = (a: number, b: number, tol: number, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} esperado ${b}, veio ${a}`);

test('deslocar um retângulo para fora com cantos redondos: área = lados + quatro quartos de círculo', () => {
  const d = 10, w = 200, h = 100, out = offsetCommands(rect(0, 0, w, h), d, { join: 'round' });
  // Os arcos dos cantos são polígonos de 15° por segmento: o erro esperado é ~0,4% da área dos quatro quartos (≈4 px² aqui).
  near(area(out), w * h + 2 * d * (w + h) + Math.PI * d * d, 5, 'área');
});

test('deslocar com cantos retos (esquadria) cresce como um retângulo maior', () => {
  const d = 10, out = offsetCommands(rect(0, 0, 200, 100), d, { join: 'miter' });
  near(area(out), (200 + 2 * d) * (100 + 2 * d), 0.5, 'área');
});

test('deslocar para dentro encolhe o retângulo e some quando o deslocamento passa da metade', () => {
  near(area(offsetCommands(rect(0, 0, 200, 100), -10)), 180 * 80, 0.5, 'área');
  assert.equal(offsetCommands(rect(0, 0, 200, 100), -60).length, 0);
});

test('círculo deslocado continua círculo liso: poucas curvas e raio certo', () => {
  const r = 100, d = 15, out = offsetCommands(circle(0, 0, r), d);
  const curves = out.filter(c => c.type === 'C').length;
  assert.ok(curves <= 12, `curvas demais: ${curves}`);
  near(area(out), Math.PI * (r + d) ** 2, Math.PI * (r + d) ** 2 * 0.002, 'área');
});

test('furo (regra par-ímpar) cresce para dentro quando o contorno cresce para fora', () => {
  const ring = [...rect(0, 0, 200, 200), ...rect(60, 60, 80, 80)];
  const region = commandsRegion(ring, 'evenodd');
  near(region.reduce((s, r) => s + ringArea(r.pts), 0), 200 * 200 - 80 * 80, 0.5, 'área base');
  const grown = offsetRegion(region, 10, 'miter'), islands = regionIslands(grown);
  assert.equal(islands.length, 1);
  assert.equal(islands[0].length, 2, 'uma ilha com um furo');
  near(grown.reduce((s, r) => s + ringArea(r.pts), 0), 220 * 220 - 60 * 60, 1, 'área com furo menor');
});

test('duas formas sobrepostas se unem num contorno só (linha de corte sem recortes internos)', () => {
  const both = [...rect(0, 0, 100, 100), ...rect(60, 0, 100, 100)];
  const out = offsetCommands(both, 5, { join: 'miter' });
  assert.equal(out.filter(c => c.type === 'M').length, 1, 'um contorno só');
  near(area(out), (160 + 10) * (100 + 10), 1, 'área da união');
});

test('duas formas afastadas dentro da sangria também se unem; afastadas demais ficam separadas', () => {
  const near1 = [...rect(0, 0, 50, 50), ...rect(58, 0, 50, 50)];
  assert.equal(offsetCommands(near1, 5, { join: 'miter' }).filter(c => c.type === 'M').length, 1);
  const far = [...rect(0, 0, 50, 50), ...rect(80, 0, 50, 50)];
  assert.equal(offsetCommands(far, 5, { join: 'miter' }).filter(c => c.type === 'M').length, 2);
});

test('traço de uma linha aberta com pontas redondas cobre o retângulo mais as duas meias-luas', () => {
  const lines = flattenCommands([{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 100, y: 0 }], 0.02 * MM);
  const region = strokeRegion(lines, 5, 'round', 'round');
  near(region.reduce((s, r) => s + ringArea(r.pts), 0), 100 * 10 + Math.PI * 25, 1, 'área do traço');
});

test('forma com 1.000 nós desloca em bem menos de 1 segundo e dá caminho válido', () => {
  const n = 1000, pts: PathCommand[] = [];
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, r = 400 + 40 * Math.sin(a * 12); pts.push({ type: i ? 'L' : 'M', x: r * Math.cos(a), y: r * Math.sin(a) } as PathCommand); }
  pts.push({ type: 'Z' });
  const t = performance.now(), out = offsetCommands(pts, 12), ms = performance.now() - t;
  assert.ok(ms < 1000, `demorou ${ms.toFixed(0)} ms`);
  assert.ok(out.length > 4 && out.every(c => c.type === 'Z' || Number.isFinite(c.x)));
  assert.ok(ringsToCommands([], 0.1).length === 0);
});
