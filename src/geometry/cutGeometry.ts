import paper from 'paper';
import type { PathCommand, VectorObject } from '../document/model.ts';
import { commandsToSvg, mapCommands, type Point } from './pathGeometry.ts';
import { matrixOf } from './objectTransforms.ts';
import { normalizeCommands, splitContours } from './compoundPaths.ts';
import { worldCommands } from './worldGeometry.ts';
import { parseProject } from '../document/persistence.ts';
import type { BooleanResult } from './booleanGeometry.ts';
import { cropFromWorld, cropWorld, withCrop } from '../bitmap/imageCrop.ts';

/**
 * Ferramentas de corte do CorelDRAW (grupo Cortar): Cortar (retângulo), Faca (linha), Borracha (pincel) e
 * Excluir segmento virtual (trecho entre interseções). Calculadas com Paper.js, sem rasterizar.
 */
export type CutOperation = 'crop' | 'knife' | 'erase' | 'virtualDelete' | 'smartFill';
export interface CutParams {
  crop?: { x: number; y: number; width: number; height: number };
  /** Laço poligonal: mantém o que fica dentro (`keep`) ou apaga o que fica dentro (`remove`). */
  lasso?: { points: Point[]; mode: 'keep' | 'remove' };
  /**
   * Faca: linha de 2 pontos `a`→`b` (corta de lado a lado) ou, com `points`, à mão livre (segue o traço).
   * `gap`: largura tirada ao longo do corte (Dividir = 0,01 mm; Espaço = a largura escolhida; ausente = corte exato).
   * `keepOne`: as peças de cada objeto continuam um objeto só (com várias partes).
   */
  knife?: { a: Point; b: Point; points?: Point[]; gap?: number; keepOne?: boolean };
  /** Borracha: `nib` redonda (padrão) ou quadrada; `tolerance` = tremida aceita no traço (2 px da tela). */
  erase?: { points: Point[]; radius: number; nib?: 'round' | 'square'; tolerance?: number };
  /** Excluir segmento virtual: ponto clicado; `ids[0]` é o objeto clicado e os demais servem de cortadores. */
  point?: Point;
  /** Preenchimento inteligente: cores e caneta do novo objeto (o ponto vem em `point`). */
  style?: { fill: string; stroke: string; strokeWidth: number };
}
const cuttable = (objects: VectorObject[], o: VectorObject) => (o.type === 'path' && !!o.commands?.length) || o.type === 'rectangle' || o.type === 'ellipse'
  ? !o.clipParent && !objects.some(c => c.clipParent === o.id) : false;
const isClosed = (o: VectorObject) => o.type !== 'path' || splitContours(o.commands!).every(c => c.at(-1)?.type === 'Z');
/** Comandos de um item do Paper.js, respeitando caminhos abertos. */
function itemCommands(item: paper.PathItem): PathCommand[] {
  const paths = item instanceof paper.CompoundPath ? item.children as paper.Path[] : [item as paper.Path], commands: PathCommand[] = [];
  for (const path of paths) {
    const s = path.segments;
    if (s.length < 2 || path.length < 1e-6) continue;
    commands.push({ type: 'M', x: s[0].point.x, y: s[0].point.y });
    const count = path.closed ? s.length : s.length - 1;
    for (let i = 0; i < count; i++) {
      const a = s[i], b = s[(i + 1) % s.length];
      if (a.handleOut.isZero() && b.handleIn.isZero()) commands.push({ type: 'L', x: b.point.x, y: b.point.y });
      else { const c1 = a.point.add(a.handleOut), c2 = b.point.add(b.handleIn); commands.push({ type: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: b.point.x, y: b.point.y }); }
    }
    if (path.closed) commands.push({ type: 'Z' });
  }
  return commands;
}
/** Novo caminho com o estilo de `base` (cores, caneta, transparência, camada e grupo). */
export function fromWorld(base: VectorObject, world: PathCommand[], name: string, open: boolean): VectorObject | null {
  if (!world.length) return null;
  if (world.length > 10000) throw new Error('Resultado excede o limite de 10.000 comandos.');
  const box = normalizeCommands(world), m = matrixOf(base);
  const stroke = (base.strokeWidth ?? 0) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const storage = Math.min(1, 9000 / Math.max(box.width, box.height), stroke ? 1000 / stroke : 1);
  const geometry = normalizeCommands(mapCommands(world, p => ({ x: (p.x - box.x) * storage, y: (p.y - box.y) * storage })));
  const { id: _i, type: _t, x: _x, y: _y, width: _w, height: _h, commands: _c, pathSize: _p, nodeModes: _n, transform: _m, cornerRadius: _r, cornerRadii: _rr, cornerType: _ct, ...style } = base;
  // Caminho que ficou aberto não tem preenchimento; sem contorno ele sumiria, então recebe um traço preto fino.
  const openStyle: Partial<VectorObject> = open ? { fill: 'none', fillGradient: undefined, ...(!base.stroke || base.stroke === 'none' ? { stroke: '#000000', strokeWidth: 1 } : {}) } : {};
  const object: VectorObject = { ...style, ...openStyle, id: crypto.randomUUID(), type: 'path', name, ...geometry, fillRule: 'nonzero', transform: [1 / storage, 0, 0, 1 / storage, box.x, box.y] };
  if (object.strokeWidth !== undefined) object.strokeWidth = (openStyle.strokeWidth ?? stroke) * storage;
  if (object.fillGradient === undefined) delete object.fillGradient;
  return object;
}
/** O formato só aceita um contorno aberto por caminho (no fim): trechos abertos extras viram objetos próprios. */
function fromWorldParts(base: VectorObject, world: PathCommand[], name: string, open: boolean): VectorObject[] {
  const contours = splitContours(world), closed = contours.filter(c => c.at(-1)?.type === 'Z'), opens = contours.filter(c => c.at(-1)?.type !== 'Z');
  if (opens.length <= 1) { const o = fromWorld(base, [...closed, ...opens].flat(), name, open || opens.length > 0); return o ? [o] : []; }
  const parts = [[...closed, opens[0]].flat(), ...opens.slice(1)];
  return parts.flatMap((part, i) => { const o = fromWorld(base, part, `${name} (parte ${i + 1})`, true); return o ? [o] : []; });
}
const unite = (items: paper.PathItem[]): paper.PathItem => items.length === 1 ? items[0] : unite(Array.from({ length: Math.ceil(items.length / 2) }, (_, i) => items[2 * i + 1] ? items[2 * i].unite(items[2 * i + 1], { insert: false }) : items[2 * i]));
/** Ramer-Douglas-Peucker: tira os pontos que ficam a menos de `tolerance` da reta entre os vizinhos que ficam. */
export function simplifyPolyline(points: Point[], tolerance: number): Point[] {
  const pts = points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) > 1e-9);
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length), stack: [number, number][] = [[0, pts.length - 1]];
  keep[0] = 1; keep[pts.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop()!, A = pts[a], B = pts[b], dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy);
    let max = -1, at = -1;
    for (let i = a + 1; i < b; i++) { const p = pts[i], d = len < 1e-12 ? Math.hypot(p.x - A.x, p.y - A.y) : Math.abs(dy * (p.x - A.x) - dx * (p.y - A.y)) / len; if (d > max) { max = d; at = i; } }
    if (at > 0 && max > tolerance) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/** Comandos de um caminho aberto ajustado (simplify do Paper.js), sem o M inicial. */
const curveCommands = (path: paper.Path): PathCommand[] => itemCommands(path).slice(1);
/**
 * Reajusta as bordas da faixa em Béziers: arestas longas (retas de verdade) ficam como estão; sequências de arestas
 * curtas (arcos e trechos curvos achatados) viram poucas curvas, com erro menor que `tolerance`.
 */
function refitBand(scope: paper.PaperScope, band: paper.PathItem, tolerance: number, long: number): paper.PathItem {
  const children = band instanceof scope.CompoundPath ? band.children as paper.Path[] : [band as paper.Path], commands: PathCommand[] = [];
  for (const child of children) {
    const flat = child.clone({ insert: false }) as paper.Path; flat.flatten(tolerance / 4);
    const pts = flat.segments.map(s => ({ x: s.point.x, y: s.point.y })), n = pts.length;
    if (n < 3) continue;
    const isLong = (i: number) => Math.hypot(pts[(i + 1) % n].x - pts[i].x, pts[(i + 1) % n].y - pts[i].y) > long;
    const start = pts.findIndex((_, i) => isLong(i));
    if (start < 0) { flat.closed = true; flat.simplify(tolerance * tolerance); commands.push(...itemCommands(flat)); continue; }
    commands.push({ type: 'M', x: pts[start].x, y: pts[start].y });
    let run: Point[] = [];
    const flush = () => {
      if (run.length >= 3) { const fit = new scope.Path({ segments: run.map(p => [p.x, p.y]), insert: false }); fit.simplify(tolerance * tolerance); commands.push(...curveCommands(fit)); }
      else if (run.length === 2) commands.push({ type: 'L', x: run[1].x, y: run[1].y });
      run = [];
    };
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n, j = (i + 1) % n;
      if (isLong(i)) { flush(); commands.push({ type: 'L', x: pts[j].x, y: pts[j].y }); run = [pts[j]]; }
      else { if (!run.length) run = [pts[i]]; run.push(pts[j]); }
    }
    flush(); commands.push({ type: 'Z' });
  }
  if (!commands.length) return band;
  // Regra nonzero: um cruzamento mínimo do reajuste não abre furo na faixa (os furos de verdade vêm no sentido contrário).
  const result = new scope.CompoundPath({ pathData: commandsToSvg(commands), insert: false }); result.fillRule = 'nonzero';
  return result;
}
/** Fresta do “Dividir” da faca: 0,01 mm (em px de 96 dpi). */
export const KNIFE_HAIR = 0.01 * 96 / 25.4;
/**
 * Faixa de um traço (borracha e faca à mão livre). A linha do mouse é afinada (RDP, `tolerance`) e, com `smooth`,
 * ajustada em curvas; a faixa junta trechos retos e juntas redondas e as bordas voltam a ser poucas Béziers.
 * Assim a borda que fica no objeto é lisa e com poucos nós. Ponta quadrada: retângulos com cantos em esquadria.
 * TODO: trocar pelo motor de deslocamento (offset) compartilhado quando ele existir (trabalho do “contorno”).
 */
export function strokeBand(scope: paper.PaperScope, points: Point[], radius: number, options: { nib?: 'round' | 'square'; tolerance?: number; smooth?: boolean } = {}): paper.PathItem {
  const nib = options.nib ?? 'round', smooth = options.smooth !== false, tol = Math.max(options.tolerance ?? 0, radius / 10, 1e-6);
  // Tremida da mão: média móvel curta (pesos 1-2-3-2-1) antes de afinar; as pontas do traço ficam onde estão.
  const steady = smooth && points.length > 4 ? points.map((p, i) => {
    if (i < 2 || i > points.length - 3) return p;
    const w = [1, 2, 3, 2, 1]; let x = 0, y = 0;
    for (let k = -2; k <= 2; k++) { x += points[i + k].x * w[k + 2]; y += points[i + k].y * w[k + 2]; }
    return { x: x / 9, y: y / 9 };
  }) : points;
  let line = simplifyPolyline(steady, smooth ? tol / 2 : tol);
  if (!line.length) throw new Error('Arraste a borracha sobre o objeto.');
  if (line.length === 1 || line.every(p => Math.hypot(p.x - line[0].x, p.y - line[0].y) < 1e-9)) {
    const c = line[0];
    return nib === 'square' ? new scope.Path.Rectangle({ point: [c.x - radius, c.y - radius], size: [2 * radius, 2 * radius], insert: false }) : new scope.Path.Circle({ center: [c.x, c.y], radius, insert: false });
  }
  const parts: paper.PathItem[] = [];
  if (nib === 'square') {
    // Cada trecho é um retângulo estendido pela meia largura nas duas pontas (pontas quadradas e juntas em esquadria).
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-9) continue;
      const d = { x: (b.x - a.x) / len * radius, y: (b.y - a.y) / len * radius }, nx = -d.y, ny = d.x;
      parts.push(new scope.Path({ segments: [[a.x - d.x + nx, a.y - d.y + ny], [b.x + d.x + nx, b.y + d.y + ny], [b.x + d.x - nx, b.y + d.y - ny], [a.x - d.x - nx, a.y - d.y - ny]], closed: true, insert: false }));
    }
    return unite(parts);
  }
  if (smooth && line.length > 2) {
    // Ajuste de curvas da linha afinada; depois ela é achatada fino só para montar a faixa.
    const fit = new scope.Path({ segments: line.map(p => [p.x, p.y]), insert: false });
    fit.simplify(tol * tol); fit.flatten(Math.max(radius / 20, tol / 4));
    line = fit.segments.map(s => ({ x: s.point.x, y: s.point.y })).slice(0, 4000);
  }
  // Contorno da faixa num passo só (como os traçadores de contorno): lado esquerdo indo, ponta redonda, lado direito
  // voltando, ponta redonda. Nas viradas, o lado de fora ganha um arco e o de dentro passa pelo ponto da linha;
  // a regra nonzero resolve as sobreposições (resolveCrossings + reorient do Paper.js), sem unir milhares de peças.
  const pts = line.filter((p, i) => i === 0 || Math.hypot(p.x - line[i - 1].x, p.y - line[i - 1].y) > 1e-9);
  const dirs = pts.slice(1).map((p, i) => { const l = Math.hypot(p.x - pts[i].x, p.y - pts[i].y); return { x: (p.x - pts[i].x) / l, y: (p.y - pts[i].y) / l }; });
  const off = (p: Point, d: Point, s: number) => ({ x: p.x - d.y * radius * s, y: p.y + d.x * radius * s });
  const arc = (c: Point, from: Point, sweep: number, out: Point[]) => {
    const steps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 18))), a0 = Math.atan2(from.y - c.y, from.x - c.x);
    for (let k = 0; k <= steps; k++) { const a = a0 + sweep * k / steps; out.push({ x: c.x + Math.cos(a) * radius, y: c.y + Math.sin(a) * radius }); }
  };
  const side = (s: number) => {
    const out: Point[] = [off(pts[0], dirs[0], s)];
    for (let j = 1; j < pts.length - 1; j++) {
      const d0 = dirs[j - 1], d1 = dirs[j], turn = Math.atan2(d0.x * d1.y - d0.y * d1.x, d0.x * d1.x + d0.y * d1.y), p = pts[j];
      if (s * turn <= 0) arc(p, off(p, d0, s), turn, out); else out.push(off(p, d0, s), p, off(p, d1, s));
    }
    out.push(off(pts[pts.length - 1], dirs[dirs.length - 1], s));
    return out;
  };
  const outline: Point[] = side(1);
  arc(pts[pts.length - 1], outline[outline.length - 1], -Math.PI, outline);
  outline.push(...side(-1).reverse());
  arc(pts[0], outline[outline.length - 1], -Math.PI, outline);
  const raw = new scope.CompoundPath({ children: [new scope.Path({ segments: outline.map(p => [p.x, p.y]), closed: true, insert: false })], insert: false });
  raw.fillRule = 'nonzero';
  const band = (raw as unknown as { resolveCrossings(): paper.CompoundPath }).resolveCrossings().reorient(true, true);
  return smooth ? refitBand(scope, band, Math.min(tol / 2, radius / 8), radius * 4) : band;
}
/** Separa um resultado em peças: cada contorno externo com os seus furos (contornos de resultado não se cruzam). */
function separatePieces(scope: paper.PaperScope, item: paper.PathItem): paper.PathItem[] {
  const all = item instanceof scope.CompoundPath ? item.children as paper.Path[] : [item as paper.Path];
  const children = all.filter(c => c.segments.length > 1 && Math.abs(c.area) > 1e-9);
  if (children.length <= 1) return children.length ? [item] : [];
  const info = children.map(c => { const p = c.clone({ insert: false }) as paper.Path; p.clockwise = true; return { c, p, area: Math.abs(c.area), at: c.firstSegment.point }; });
  const depth = info.map(k => info.filter(o => o !== k && o.area > k.area && o.p.contains(k.at)).length);
  return info.flatMap((outer, i) => {
    if (depth[i] % 2) return [];
    const holes = info.filter((h, j) => depth[j] === depth[i] + 1 && h.area < outer.area && outer.p.contains(h.at));
    return [new scope.CompoundPath({ children: [outer.c, ...holes.map(h => h.c)].map(c => c.clone({ insert: false })), insert: false })];
  });
}
const FAR = 1e6;
/**
 * Área fechada que contém o ponto, formada pelos contornos fechados: dentro de formas, é a interseção das que
 * contêm o ponto menos as que não o contêm; fora de todas, é o "buraco" da união que envolve o ponto.
 */
function smartFillRegion(scope: paper.PaperScope, shapes: paper.PathItem[], click: Point): paper.PathItem {
  const at = new scope.Point(click.x, click.y);
  const inside = shapes.filter(s => s.contains(at)), outside = shapes.filter(s => !s.contains(at));
  let region: paper.PathItem;
  if (inside.length) {
    region = inside.slice(1).reduce<paper.PathItem>((r, s) => r.intersect(s, { insert: false }), inside[0]);
    for (const s of outside) if (s.bounds.intersects(region.bounds)) region = region.subtract(s, { insert: false });
  } else {
    if (!shapes.length) throw new Error('Clique dentro de uma área fechada pelas formas.');
    const all = unite(shapes);
    const rings = (all instanceof scope.CompoundPath ? all.children as paper.Path[] : [all as paper.Path]).filter(c => c.closed && c.bounds.contains(at));
    const ring = rings.map(c => { const p = (c.clone({ insert: false }) as paper.Path); p.clockwise = true; return p; }).filter(p => p.contains(at)).sort((a, b) => Math.abs(a.area) - Math.abs(b.area))[0];
    if (!ring) throw new Error('Clique dentro de uma área fechada pelas formas (o ponto está fora de todas).');
    region = ring.subtract(all, { insert: false });
  }
  if (!region.contains(at) || Math.abs((region as paper.Path).area) < 1e-6) throw new Error('Não há área fechada neste ponto.');
  // Mantém só a parte que contém o clique (a diferença pode deixar pedaços separados).
  if (region instanceof scope.CompoundPath) {
    // Contorno externo = o menor contorno que envolve o clique; furos = contornos logo abaixo dele na hierarquia.
    const children = (region.children as paper.Path[]).map(c => { const p = c.clone({ insert: false }) as paper.Path; p.clockwise = true; return { path: p, inner: c.firstSegment.point }; });
    // Contornos de um resultado booleano não se cruzam: um ponto do contorno basta para saber quem envolve quem.
    const depth = (k: typeof children[number]) => children.filter(o => o !== k && Math.abs(o.path.area) > Math.abs(k.path.area) && o.path.contains(k.inner)).length;
    const outer = children.filter(c => c.path.contains(at)).sort((a, b) => Math.abs(a.path.area) - Math.abs(b.path.area))[0];
    if (outer) {
      const level = depth(outer), holes = children.filter(c => c !== outer && Math.abs(c.path.area) < Math.abs(outer.path.area) && outer.path.contains(c.inner) && depth(c) === level + 1);
      region = holes.reduce<paper.PathItem>((r, h) => r.subtract(h.path, { insert: false }), outer.path);
    }
  }
  return region;
}
export function performCut(objects: VectorObject[], ids: string[], operation: CutOperation, params: CutParams): BooleanResult {
  const scope = new paper.PaperScope(); scope.setup(new scope.Size(1, 1));
  try {
    const item = (o: VectorObject) => { const p = new scope.CompoundPath({ pathData: commandsToSvg(worldCommands(o)), insert: false }); p.fillRule = o.fillRule ?? 'nonzero'; return p; };
    const replaced = new Map<string, VectorObject[]>(), resultIds: string[] = [];
    const put = (o: VectorObject, list: (VectorObject | VectorObject[] | null)[]) => { const kept = list.flat().filter((x): x is VectorObject => !!x); replaced.set(o.id, kept); resultIds.push(...kept.map(x => x.id)); };
    const targets = objects.filter(o => ids.includes(o.id) && cuttable(objects, o));
    if (operation === 'smartFill') {
      const click = params.point, style = params.style;
      if (!click || !style) throw new Error('Clique dentro de uma área fechada.');
      const created = smartFillRegion(scope, targets.filter(isClosed).map(item), click);
      const base: VectorObject = { id: '', type: 'path', name: 'Preenchimento inteligente', x: 0, y: 0, width: 0, height: 0, fill: style.fill, stroke: style.stroke, strokeWidth: style.stroke === 'none' ? 0 : style.strokeWidth };
      const object = fromWorld(base, itemCommands(created), 'Preenchimento inteligente', false);
      if (!object) throw new Error('A área clicada está vazia.');
      if (object.stroke === 'none') delete object.strokeWidth;
      const output = [...objects, object];
      parseProject(JSON.stringify({ version: 1, id: 'cut-validation', name: 'Cut', artboard: { width: 1, height: 1 }, objects: output }));
      return { objects: output, resultId: object.id, resultIds: [object.id] };
    }
    if (operation === 'crop') {
      const r = params.crop, lasso = params.lasso;
      let cutter: paper.PathItem;
      if (lasso) { if (lasso.points.length < 3) throw new Error('Feche o laço com pelo menos 3 pontos.'); cutter = new scope.Path({ segments: lasso.points.map(p => [p.x, p.y]), closed: true, insert: false }); }
      else { if (!r || r.width < 1e-6 || r.height < 1e-6) throw new Error('Arraste um retângulo para cortar.'); cutter = new scope.Path.Rectangle({ point: [r.x, r.y], size: [r.width, r.height], insert: false }); }
      const remove = lasso?.mode === 'remove';
      // Só altera o que a área toca (ou o que fica todo de fora, ao manter): o resto da página fica como está.
      const touched = (shape: paper.PathItem) => shape.bounds.intersects(cutter.bounds) || !remove;
      // Apagar dentro: só se o laço cruza a forma, a cobre inteira ou fica todo dentro dela (abre um buraco).
      const cutterPoint = (cutter as paper.Path).firstSegment.point;
      const overlaps = (shape: paper.PathItem) => shape.getIntersections(cutter).length > 0 || cutter.contains((shape.children[0] as paper.Path | undefined)?.firstSegment?.point ?? shape.bounds.center) || shape.contains(cutterPoint);
      for (const o of targets) {
        const closed = isClosed(o), shape = item(o), options = closed ? { insert: false } : { insert: false, trace: false };
        if (!touched(shape)) continue;
        if (remove && !overlaps(shape)) continue;
        put(o, [fromWorldParts(o, itemCommands(remove ? shape.subtract(cutter, options) : shape.intersect(cutter, options)), o.name, !closed)]);
      }
      // Bitmaps (JPG, PNG…): a imagem continua inteira e ganha um contorno de recorte, editável na ferramenta Forma.
      for (const o of objects.filter(o => ids.includes(o.id) && o.type === 'image' && !o.clipParent)) {
        const shape = new scope.CompoundPath({ pathData: commandsToSvg(cropWorld(o)), insert: false }); shape.fillRule = 'evenodd';
        if (!shape.bounds.intersects(cutter.bounds)) { if (!remove) put(o, []); continue; }
        if (remove && !overlaps(shape)) continue;
        const result = itemCommands(remove ? shape.subtract(cutter, { insert: false }) : shape.intersect(cutter, { insert: false }));
        put(o, [result.length ? withCrop(o, cropFromWorld(o, result)) : null]);
      }
    } else if (operation === 'knife') {
      const k = params.knife, free = !!k?.points && k.points.length >= 2;
      if (!k || (!free && Math.hypot(k.b.x - k.a.x, k.b.y - k.a.y) < 1e-6)) throw new Error('Arraste a faca atravessando o objeto.');
      const gap = Math.max(0, k.gap ?? 0);
      let line: paper.Path, pieces: (shape: paper.PathItem) => paper.PathItem[];
      if (free) {
        // Mão livre: o corte segue o traço desenhado; tira uma fresta (no mínimo a do Dividir) ao longo dele.
        const pts = simplifyPolyline(k.points!, Math.max(gap, KNIFE_HAIR) / 4);
        line = new scope.Path({ segments: pts.map(p => [p.x, p.y]), insert: false });
        const band = strokeBand(scope, pts, Math.max(gap, KNIFE_HAIR) / 2, { smooth: false });
        pieces = shape => separatePieces(scope, shape.subtract(band, { insert: false }));
      } else {
        // Linha de 2 pontos: corta de lado a lado, seguindo a reta além das pontas; com fresta, cada lado recua gap/2.
        const len = Math.hypot(k.b.x - k.a.x, k.b.y - k.a.y), d = { x: (k.b.x - k.a.x) / len, y: (k.b.y - k.a.y) / len }, n = { x: -d.y, y: d.x };
        line = new scope.Path.Line({ from: [k.a.x, k.a.y], to: [k.b.x, k.b.y], insert: false });
        const half = (s: number) => { const o = { x: s * n.x * gap / 2, y: s * n.y * gap / 2 }, a = { x: k.a.x + o.x, y: k.a.y + o.y }, b = { x: k.b.x + o.x, y: k.b.y + o.y }; return new scope.Path({ segments: [[a.x - d.x * FAR, a.y - d.y * FAR], [b.x + d.x * FAR, b.y + d.y * FAR], [b.x + d.x * FAR + s * n.x * FAR, b.y + d.y * FAR + s * n.y * FAR], [a.x - d.x * FAR + s * n.x * FAR, a.y - d.y * FAR + s * n.y * FAR]], closed: true, insert: false }); };
        pieces = shape => [half(1), half(-1)].flatMap(h => separatePieces(scope, shape.intersect(h, { insert: false })));
      }
      // Corta o que o traço cruza ou o que tem uma ponta do traço dentro (a reta de 2 pontos segue além das pontas).
      const touches = (shape: paper.PathItem) => shape.getIntersections(line).length > 0 || (!free && (shape.contains(line.firstSegment.point) || shape.contains(line.lastSegment.point)));
      for (const o of targets) {
        const shape = item(o);
        if (!touches(shape)) continue;
        if (isClosed(o)) {
          // Cada peça separada vira um objeto (Manter como um objeto: um objeto de várias partes); se sobra uma peça só, nada muda.
          const cut = pieces(shape);
          if (cut.length < 2) continue;
          put(o, k.keepOne ? [fromWorldParts(o, cut.flatMap(itemCommands), o.name, false)] : cut.map((p, i) => fromWorldParts(o, itemCommands(p), `${o.name} (parte ${i + 1})`, false)));
          continue;
        }
        // Caminho aberto: separa nos pontos em que a faca o cruza.
        if (!shape.getIntersections(line).length) continue;
        const parts: paper.Path[] = [];
        for (const child of (shape.children as paper.Path[]).map(c => c.clone({ insert: false }) as paper.Path)) {
          const offsets = [...new Set(child.getIntersections(line).map(l => l.offset))].sort((a, b) => b - a);
          const rest: paper.Path = child;
          for (const off of offsets) { if (off < 1e-6 || off > rest.length - 1e-6) continue; const tail = rest.splitAt(rest.getLocationAt(off)); if (tail) parts.push(tail); }
          parts.push(rest);
        }
        put(o, parts.reverse().map((p, i) => fromWorldParts(o, itemCommands(p), `${o.name} (parte ${i + 1})`, true)));
      }
      // Bitmaps: cada peça é a imagem inteira com um recorte próprio (editável na ferramenta Forma), como no TraceDraw.
      for (const o of objects.filter(o => ids.includes(o.id) && o.type === 'image' && !o.clipParent && !objects.some(c => c.clipParent === o.id))) {
        const shape = new scope.CompoundPath({ pathData: commandsToSvg(cropWorld(o)), insert: false }); shape.fillRule = 'evenodd';
        if (!touches(shape)) continue;
        const cut = pieces(shape);
        if (cut.length < 2) continue;
        put(o, k.keepOne ? [withCrop(o, cropFromWorld(o, cut.flatMap(itemCommands)))] : cut.map((p, i) => { const piece = withCrop(o, cropFromWorld(o, itemCommands(p))); return i ? { ...piece, id: crypto.randomUUID(), name: `${o.name} (parte ${i + 1})` } : piece; }));
      }
    } else if (operation === 'erase') {
      const e = params.erase; if (!e || !e.points.length || !(e.radius > 0)) throw new Error('Arraste a borracha sobre o objeto.');
      const b = strokeBand(scope, e.points, e.radius, { nib: e.nib, tolerance: e.tolerance });
      for (const o of targets) {
        const shape = item(o);
        // Só altera o que o pincel tocou: cruzou o contorno ou cobriu o objeto inteiro.
        const first = (shape.children[0] as paper.Path | undefined)?.firstSegment?.point;
        // Também quando o traço fica todo dentro do objeto (abre um buraco, como o clique que apaga um ponto).
        const inside = (b instanceof scope.CompoundPath ? (b.children[0] as paper.Path | undefined) : (b as paper.Path))?.firstSegment?.point;
        if (!shape.bounds.intersects(b.bounds) || (!shape.getIntersections(b).length && !(first && b.contains(first)) && !(inside && isClosed(o) && shape.contains(inside)))) continue;
        const closed = isClosed(o), result = shape.subtract(b, closed ? { insert: false } : { insert: false, trace: false });
        put(o, [fromWorldParts(o, itemCommands(result), o.name, !closed)]);
      }
    } else {
      const click = params.point, target = objects.find(o => o.id === ids[0]);
      if (!click || !target || !cuttable(objects, target)) throw new Error('Clique sobre o trecho de uma linha ou forma.');
      const shape = item(target), at = new scope.Point(click.x, click.y);
      const children = (shape.children as paper.Path[]).map(c => c.clone({ insert: false }) as paper.Path);
      let index = 0, nearest = Infinity;
      children.forEach((c, i) => { const d = c.getNearestPoint(at).getDistance(at); if (d < nearest) { nearest = d; index = i; } });
      const child = children[index], cutters = objects.filter(o => o.id !== target.id && ids.includes(o.id) && cuttable(objects, o)).map(item);
      const offsets = [...cutters.flatMap(c => child.getIntersections(c).map(l => l.offset)), ...child.getIntersections(null as unknown as paper.PathItem).map(l => l.offset)]
        .sort((a, b) => a - b).filter((v, i, a) => i === 0 || v - a[i - 1] > 1e-6);
      const o = child.getNearestLocation(at).offset, L = child.length, keep: paper.Path[] = [];
      if (child.closed) {
        if (offsets.length >= 2) {
          // Intervalo (prev, next) que contém o clique; abre em next e corta em prev: sobra next → prev.
          const next = offsets.find(v => v > o) ?? offsets[0], prev = [...offsets].reverse().find(v => v < o) ?? offsets.at(-1)!;
          child.splitAt(child.getLocationAt(next));
          const q = ((prev - next) % L + L) % L;
          if (q > 1e-6) { child.splitAt(child.getLocationAt(q)); keep.push(child); }
        }
      } else {
        const a = [...offsets].reverse().find(v => v < o) ?? 0, b = offsets.find(v => v > o) ?? L;
        const tail = b < L - 1e-6 ? child.splitAt(child.getLocationAt(b)) : null;
        if (a > 1e-6) { child.splitAt(child.getLocationAt(a)); keep.push(child); }
        if (tail) keep.push(tail);
      }
      const others = children.filter((_, i) => i !== index), world = [...others, ...keep].flatMap(p => itemCommands(p));
      const nowOpen = keep.length > 0 || !isClosed(target) || others.some(p => !p.closed);
      put(target, [fromWorldParts(target, world, target.name, nowOpen && (keep.length > 0 || !isClosed(target)))]);
    }
    if (!replaced.size) throw new Error(operation === 'knife' ? 'A faca não atravessou nenhum objeto de um lado a outro (textos: converta em curvas, Ctrl+Q).' : operation === 'erase' ? 'A borracha não tocou em nenhuma forma.' : operation === 'crop' ? 'Nada foi cortado: a área não toca nenhuma forma ou bitmap (textos: converta em curvas, Ctrl+Q).' : 'Nenhuma forma ou linha para cortar (textos e bitmaps: converta em curvas, Ctrl+Q).');
    const output = objects.flatMap(o => replaced.has(o.id) ? replaced.get(o.id)! : [o]);
    parseProject(JSON.stringify({ version: 1, id: 'cut-validation', name: 'Cut', artboard: { width: 1, height: 1 }, objects: output }));
    return { objects: output, resultId: resultIds[0] ?? null, resultIds };
  } finally { scope.project.remove(); }
}
