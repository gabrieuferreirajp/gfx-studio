import paper from 'paper';
import type { Guideline, PathCommand, VectorObject } from '../document/model.ts';
import { commandsToSvg, mapCommands } from './pathGeometry.ts';
import { normalizeCommands, splitContours } from './compoundPaths.ts';
import { worldCommands } from './worldGeometry.ts';
import { resultCommands, type BooleanResult } from './booleanGeometry.ts';
import { fromWorld } from './cutGeometry.ts';
import { parseProject } from '../document/persistence.ts';

/**
 * Construtor de formas (como no TraceDraw): as formas fechadas selecionadas são divididas em todas as partes em que
 * se cortam umas às outras (mais os vãos que elas cercam). Linhas abertas selecionadas e, se pedido, as linhas-guia
 * também dividem as partes. Arrastar solda partes num objeto novo; Alt+arrastar as remove das formas de origem.
 * O cálculo usa um espaço normalizado (maior lado = 1000), como as booleanas, e volta às coordenadas do documento.
 */
export interface ShapeRegion { commands: PathCommand[]; /** Formas que contêm a parte, de trás para a frente (vazio = vão). */ owners: string[]; box: { x: number; y: number; width: number; height: number }; area: number }
export interface ShapeRegionsResult { regions: ShapeRegion[]; ms: number; shapes: number; lines: number }
export type ShapeBuildMode = 'add' | 'delete';
export interface ShapeBuilderOptions { guides?: Guideline[]; /** Cálculo guardado no worker: o mesmo `key` reaproveita as partes. */ key?: string }
interface Part { item: paper.PathItem; owners: number[] }
interface Arrangement { scope: paper.PaperScope; parts: Part[]; shapes: VectorObject[]; items: paper.PathItem[]; box: { x: number; y: number }; scale: number; lines: number }
const NO = { insert: false };
/** Área mínima de uma parte no espaço normalizado (1000 × 1000): menor que isso é ruído numérico. */
const MIN_AREA = 1e-3, FAR = 1e5;
const usable = (objects: VectorObject[], o: VectorObject) => (o.type === 'path' && !!o.commands?.length && !!o.pathSize) || o.type === 'rectangle' || o.type === 'ellipse'
  ? !o.clipParent && !objects.some(c => c.clipParent === o.id) : false;
/** Espessura mínima (área × 2 ÷ perímetro) de uma parte ou furo: mais fino que isso é fresta de cálculo, não desenho. */
const THIN = 0.01;
const area = (item: paper.PathItem) => Math.abs((item as paper.Path).area);
const contours = (item: paper.PathItem) => item instanceof paper.CompoundPath ? item.children as paper.Path[] : [item as paper.Path];
const perimeter = (item: paper.PathItem) => contours(item).reduce((s, c) => s + c.length, 0);
/** Folga para conferir áreas: relativa à área e às frestas finas ao longo do contorno. */
const slack = (item: paper.PathItem) => area(item) * 1e-4 + THIN * perimeter(item) + MIN_AREA;
/**
 * Com bordas coincidentes (partes vizinhas, formas já recortadas) o Paper.js às vezes devolve um resultado vazio ou
 * errado. Cada booleana é conferida pela área esperada; se não bate, repete com o operando deslocado um fio
 * (milionésimos do desenho) e as frestas que isso cria são descartadas como finas demais.
 */
const JITTER: [number, number][] = [[0, 0], [0.003, 0.002], [-0.002, 0.0035], [0.0045, -0.003]];
function attempt<T>(run: (shift: (b: paper.PathItem) => paper.PathItem) => T, ok: (result: T) => boolean): T {
  let result!: T;
  for (const [dx, dy] of JITTER) {
    result = run(b => { if (!dx && !dy) return b; const j = b.clone(NO) as paper.PathItem; j.translate(new paper.Point(dx, dy)); return j; });
    if (ok(result)) return result;
  }
  return result;
}
/** Une em pares (árvore equilibrada): bem mais rápido que somar uma a uma. */
const uniteTree = (items: paper.PathItem[]): paper.PathItem => items.length === 1 ? items[0] : uniteTree(Array.from({ length: Math.ceil(items.length / 2) }, (_, i) => items[2 * i + 1] ? items[2 * i].unite(items[2 * i + 1], NO) : items[2 * i]));
/** Partes vizinhas (sem sobreposição): a união tem de ter a soma das áreas. */
const uniteAll = (items: paper.PathItem[]) => { const total = items.reduce((s, x) => s + area(x), 0), tol = items.reduce((s, x) => s + slack(x), 0); return attempt(shift => uniteTree(items.map((x, i) => i % 2 ? shift(x) : x)), u => Math.abs(area(u) - total) <= tol); };
/** Contornos fechados com profundidade (quantos outros os envolvem); os contornos de um resultado booleano não se cruzam. */
function nesting(item: paper.PathItem) {
  const kids = contours(item).filter(c => c.segments.length > 1 && Math.abs(c.area) >= MIN_AREA / 10 && 2 * Math.abs(c.area) / c.length >= THIN);
  const info = kids.map(c => { const p = c.clone(NO) as paper.Path; p.closed = true; return { p, area: Math.abs(p.area), pt: p.interiorPoint }; });
  return info.map(k => ({ ...k, depth: info.filter(o => o !== k && o.area > k.area && o.p.contains(k.pt)).length }));
}
/** Separa um resultado em partes conectadas: cada contorno externo com os seus furos. */
export function components(scope: paper.PaperScope, item: paper.PathItem): paper.PathItem[] {
  const info = nesting(item), out: paper.PathItem[] = [];
  for (const k of info) {
    if (k.depth % 2) continue;
    const holes = info.filter(h => h.depth === k.depth + 1 && h.area < k.area && k.p.contains(h.pt));
    if (k.area - holes.reduce((s, h) => s + h.area, 0) < MIN_AREA) continue;
    const outer = k.p.clone(NO) as paper.Path; outer.clockwise = true;
    if (!holes.length) { out.push(outer); continue; }
    const shape = new scope.CompoundPath({ children: [outer, ...holes.map(h => { const c = h.p.clone(NO) as paper.Path; c.clockwise = false; return c; })], insert: false });
    shape.fillRule = 'nonzero'; out.push(shape);
  }
  return out;
}
/** Divide as partes por uma área (lado da linha); `ok` diz se a parte deve ser dividida. */
function splitParts(scope: paper.PaperScope, parts: Part[], side: paper.PathItem, ok: (item: paper.PathItem) => boolean): Part[] {
  return parts.flatMap(part => {
    if (!part.item.bounds.intersects(side.bounds) || !ok(part.item)) return [part];
    const a = part.item.intersect(side, NO), b = part.item.subtract(side, NO), whole = area(part.item);
    // Linha que se cruza ou não atravessa de verdade: a soma das metades não bate, então a parte fica inteira.
    if (area(a) < MIN_AREA || area(b) < MIN_AREA || Math.abs(area(a) + area(b) - whole) > whole * 1e-4 + MIN_AREA) return [part];
    return [...components(scope, a), ...components(scope, b)].map(item => ({ item, owners: part.owners }));
  });
}
/** Lado de uma linha aberta: a linha, prolongada pelas tangentes nas pontas e fechada por um arco bem longe do desenho. */
function lineSide(scope: paper.PaperScope, line: paper.Path) {
  const first = line.firstSegment.point, last = line.lastSegment.point, t0 = line.getTangentAt(0), t1 = line.getTangentAt(line.length);
  if (!t0 || !t1 || line.length < 1e-6) return null;
  const a = first.subtract(t0.normalize(FAR)), z = last.add(t1.normalize(FAR)), c = new scope.Point(500, 500);
  const side = line.clone(NO) as paper.Path;
  side.insert(0, new scope.Segment(a)); side.add(z);
  const angA = Math.atan2(a.y - c.y, a.x - c.x), angZ = Math.atan2(z.y - c.y, z.x - c.x);
  let delta = angA - angZ; while (delta <= 0) delta += 2 * Math.PI;
  const steps = Math.max(2, Math.ceil(delta / (Math.PI / 12)));
  for (let k = 1; k < steps; k++) { const t = angZ + delta * k / steps; side.add(new scope.Point(c.x + 3 * FAR * Math.cos(t), c.y + 3 * FAR * Math.sin(t))); }
  side.closed = true;
  const rays = [new scope.Path.Line({ from: first, to: a, insert: false }), new scope.Path.Line({ from: last, to: z, insert: false })];
  return { side, first, last, rays };
}
function arrange(objects: VectorObject[], ids: string[], options: ShapeBuilderOptions): Arrangement {
  const chosen = objects.filter(o => ids.includes(o.id) && usable(objects, o)), shapes: VectorObject[] = [], world: PathCommand[][] = [], lines: PathCommand[][] = [];
  for (const o of chosen) {
    const w = worldCommands(o), contours = splitContours(w);
    if (contours.every(c => c.at(-1)?.type === 'Z')) { shapes.push(o); world.push(w); } else lines.push(...contours.filter(c => c.at(-1)?.type !== 'Z' && c.length > 1));
  }
  const guides = options.guides ?? [];
  if (!shapes.length) throw new Error('Selecione formas fechadas que se sobreponham (textos: converta em curvas, Ctrl+Q).');
  if (shapes.length < 2 && !lines.length && !guides.length) throw new Error('Selecione pelo menos duas formas sobrepostas, ou uma forma e uma linha que a atravesse.');
  if (shapes.length > 300) throw new Error('Selecione no máximo 300 formas para o Construtor de formas.');
  const b = normalizeCommands([...world, ...lines].flat()), scale = 1000 / Math.max(b.width, b.height);
  const norm = (c: PathCommand[]) => commandsToSvg(mapCommands(c, p => ({ x: (p.x - b.x) * scale, y: (p.y - b.y) * scale })));
  const scope = new paper.PaperScope(); scope.setup(new scope.Size(1, 1));
  try {
    // Autointerseções e furos resolvidos uma vez; daqui em diante todas as formas usam a regra nonzero.
    const items = world.map((w, i) => { const p = new scope.CompoundPath({ pathData: norm(w), insert: false }); p.fillRule = shapes[i].fillRule ?? 'nonzero'; const r = (p as unknown as { resolveCrossings(): paper.PathItem }).resolveCrossings().reorient(p.fillRule === 'nonzero', true); r.fillRule = 'nonzero'; return r; });
    let parts: Part[] = [], union: paper.PathItem | null = null;
    const pieces = (item: paper.PathItem, owners: number[]) => components(scope, item).map(x => ({ item: x, owners }));
    items.forEach((s, i) => {
      if (area(s) < MIN_AREA) return;
      const next: Part[] = [];
      let covered = 0;
      for (const r of parts) {
        if (!r.item.bounds.intersects(s.bounds)) { next.push(r); continue; }
        // Parte ∩ forma e parte − forma somam a parte inteira; se o Paper.js errar, a parte fica como está.
        const whole = area(r.item), cut = attempt(shift => { const t = shift(s); return [r.item.intersect(t, NO), r.item.subtract(t, NO)]; }, ([a, b]) => Math.abs(area(a) + area(b) - whole) <= slack(r.item));
        const [inter, diff] = cut;
        if (area(inter) < MIN_AREA || Math.abs(area(inter) + area(diff) - whole) > slack(r.item)) { next.push(r); continue; }
        covered += area(inter);
        next.push(...pieces(inter, [...r.owners, i]), ...pieces(diff, r.owners));
      }
      // Sobra da forma fora das anteriores: subtrair uma a uma é mais confiável no Paper.js que subtrair a união
      // (a união de formas já recortadas tem bordas coincidentes com esta e às vezes zerava a sobra).
      const expected = area(s) - covered, rest = attempt(shift => {
        let x = shift(s);
        for (let j = 0; j < i && area(x) >= MIN_AREA; j++) if (area(items[j]) >= MIN_AREA && items[j].bounds.intersects(x.bounds)) x = x.subtract(items[j], NO);
        return x;
      }, x => Math.abs(area(x) - expected) <= slack(s));
      next.push(...pieces(rest, [i]));
      union = union ? union.unite(s, NO) : s; parts = next;
    });
    // Vãos: áreas fechadas pelas formas mas fora de todas (furos da união), menos as ilhas dentro delas.
    if (union) for (const hole of nesting(union).filter(k => k.depth % 2)) { const filled = hole.p.clone(NO) as paper.Path; filled.clockwise = true; parts.push(...pieces(filled.subtract(union, NO), [])); }
    for (const g of guides) {
      const at = (g.position - (g.axis === 'x' ? b.x : b.y)) * scale;
      if (at <= 0 || at >= 1000) continue;
      const side = new scope.Path.Rectangle({ from: [-FAR, -FAR], to: g.axis === 'x' ? [at, FAR] : [FAR, at], insert: false });
      parts = splitParts(scope, parts, side, item => g.axis === 'x' ? item.bounds.left < at && item.bounds.right > at : item.bounds.top < at && item.bounds.bottom > at);
    }
    for (const l of lines) {
      const path = new scope.Path({ pathData: norm(l), insert: false }), cut = lineSide(scope, path);
      if (!cut) continue;
      // Só divide a parte que a linha atravessa de ponta a ponta (pontas fora e prolongamento sem tocar a parte).
      parts = splitParts(scope, parts, cut.side, item => item.bounds.intersects(path.bounds) && path.getIntersections(item).length >= 2 && !item.contains(cut.first) && !item.contains(cut.last) && cut.rays.every(r => !r.getIntersections(item).length));
    }
    return { scope, parts, shapes, items, box: { x: b.x, y: b.y }, scale, lines: lines.length };
  } catch (error) { scope.project.remove(); throw error; }
}
const toWorld = (arr: Arrangement, commands: PathCommand[]) => mapCommands(commands, p => ({ x: p.x / arr.scale + arr.box.x, y: p.y / arr.scale + arr.box.y }));
let cached: { key: string; arr: Arrangement } | null = null;
function release() { cached?.arr.scope.project.remove(); cached = null; }
function arrangementFor(objects: VectorObject[], ids: string[], options: ShapeBuilderOptions) {
  if (options.key && cached?.key === options.key) { cached.arr.scope.activate(); return cached.arr; }
  release();
  const arr = arrange(objects, ids, options);
  if (options.key) cached = { key: options.key, arr };
  return arr;
}
/** Todas as partes da seleção (para destacar sob o ponteiro). Com `key`, o cálculo fica guardado para o `buildShapes`. */
export function shapeRegions(objects: VectorObject[], ids: string[], options: ShapeBuilderOptions = {}): ShapeRegionsResult {
  const start = performance.now(), arr = arrangementFor(objects, ids, options);
  try {
    const regions = arr.parts.map(p => {
      const r = p.item.bounds, s = arr.scale;
      return { commands: toWorld(arr, resultCommands(p.item)), owners: p.owners.map(i => arr.shapes[i].id), box: { x: r.x / s + arr.box.x, y: r.y / s + arr.box.y, width: r.width / s, height: r.height / s }, area: area(p.item) / s / s };
    });
    return { regions, ms: Math.round(performance.now() - start), shapes: arr.shapes.length, lines: arr.lines };
  } finally { if (!options.key) arr.scope.project.remove(); }
}
/**
 * Solda (`add`) as partes escolhidas num objeto novo, com o preenchimento e o contorno do objeto da frente da
 * primeira parte, logo acima dele; ou só as remove (`delete`). As partes saem das formas de origem e a forma que
 * fica vazia é apagada. Linhas abertas e objetos fora da seleção ficam como estão.
 */
export function buildShapes(objects: VectorObject[], ids: string[], picked: number[], mode: ShapeBuildMode, options: ShapeBuilderOptions = {}): BooleanResult {
  const arr = arrangementFor(objects, ids, options), scope = arr.scope;
  try {
    const chosen = [...new Set(picked)].filter(i => Number.isInteger(i) && i >= 0 && i < arr.parts.length).map(i => arr.parts[i]), owned = chosen.filter(p => p.owners.length);
    if (!chosen.length) throw new Error('Passe o ponteiro sobre uma parte e clique ou arraste por cima das partes.');
    if (mode === 'delete' && !owned.length) throw new Error('As partes escolhidas são vãos entre as formas: não há o que remover.');
    const merged = uniteAll(chosen.map(p => p.item)), cut = mode === 'delete' ? uniteAll(owned.map(p => p.item)) : merged;
    const replaced = new Map<string, VectorObject[]>(), changed: string[] = [];
    for (const i of new Set(owned.flatMap(p => p.owners))) {
      const o = arr.shapes[i], rest = components(scope, arr.items[i].subtract(cut, NO)).flatMap(resultCommands);
      const object = rest.length ? fromWorld(o, toWorld(arr, rest), o.name, false) : null;
      replaced.set(o.id, object ? [object] : []); if (object) changed.push(object.id);
    }
    let created: VectorObject | null = null, base: VectorObject | null = null;
    if (mode === 'add') {
      base = owned.length ? arr.shapes[Math.max(...owned[0].owners)] : arr.shapes.at(-1)!;
      const commands = components(scope, merged).flatMap(resultCommands);
      created = commands.length ? fromWorld(base, toWorld(arr, commands), 'Forma construída', false) : null;
      if (!created) throw new Error('As partes escolhidas não formam uma área.');
    }
    const output = objects.flatMap(o => { const kept = replaced.get(o.id) ?? [o]; return created && o.id === base!.id ? [...kept, created] : kept; });
    parseProject(JSON.stringify({ version: 1, id: 'shape-builder-validation', name: 'Construtor', artboard: { width: 1, height: 1 }, objects: output }));
    return { objects: output, resultId: created?.id ?? null, resultIds: [...(created ? [created.id] : []), ...changed] };
  } finally { if (options.key) release(); else scope.project.remove(); }
}
