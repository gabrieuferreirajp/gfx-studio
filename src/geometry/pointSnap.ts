import type { PathCommand, VectorObject } from '../document/model.ts';
import { worldCommands } from './worldGeometry.ts';
import { objectCorners } from './objectTransforms.ts';
import { flatten } from '../io/exporters.ts';

/**
 * Encaixe de pontos em objetos (como "Alinhar a › Objetos" do CorelDRAW e do TraceDraw): ao desenhar ou editar nós,
 * o ponteiro é puxado para o nó, o meio de um lado, o centro ou a borda de outro objeto e para a página, e o editor
 * mostra o que encostou. Cada objeto guarda os seus pontos (por identidade, como o resto do editor): só o objeto que
 * mudou é recalculado enquanto se arrasta.
 */
export type SnapKind = 'node' | 'quadrant' | 'cross' | 'mid' | 'center' | 'edge' | 'page';
export interface Snap { x: number; y: number; kind: SnapKind }
export interface SnapEntry { id: string; points: Snap[]; segments: number[]; x1: number; y1: number; x2: number; y2: number }
/** Nome de cada tipo de encaixe, como aparece junto ao ponteiro. */
export const snapLabels: Record<SnapKind, string> = { node: 'Nó', quadrant: 'Quadrante', cross: 'Interseção', mid: 'Meio', center: 'Centro', edge: 'Borda', page: 'Página' };
const MAX_SEGMENTS = 20000;
const cache = new WeakMap<VectorObject, SnapEntry | null>();

/** Pontos e lados de um objeto, em coordenadas do documento (retângulo, elipse, curva, bitmap e a caixa do texto). */
export function snapEntry(o: VectorObject): SnapEntry | null {
  const hit = cache.get(o);
  if (hit !== undefined) return hit;
  let entry: SnapEntry | null = null;
  try {
    const commands: PathCommand[] = o.type === 'text' ? [...objectCorners(o).map((p, i): PathCommand => ({ type: i ? 'L' : 'M', x: p.x, y: p.y })), { type: 'Z' }] : worldCommands(o);
    const points: Snap[] = [], seen = new Set<string>();
    const add = (x: number, y: number, kind: SnapKind) => { const key = `${kind}:${x.toFixed(3)}:${y.toFixed(3)}`; if (!seen.has(key)) { seen.add(key); points.push({ x, y, kind }); } };
    let cx = 0, cy = 0, sx = 0, sy = 0, curves = 0;
    for (const c of commands) {
      if (c.type === 'M') { cx = sx = c.x; cy = sy = c.y; add(cx, cy, o.type === 'ellipse' ? 'quadrant' : 'node'); continue; }
      if (c.type === 'Z') { if (Math.hypot(cx - sx, cy - sy) > 1e-6) add((cx + sx) / 2, (cy + sy) / 2, 'mid'); cx = sx; cy = sy; continue; }
      if (c.type === 'L') add((cx + c.x) / 2, (cy + c.y) / 2, 'mid');
      // A elipse tem 16 arcos: só os quatro pontos cardeais são nós de verdade.
      else if (o.type === 'ellipse' && ++curves % 4 !== 0) { cx = c.x; cy = c.y; continue; }
      add(c.x, c.y, o.type === 'ellipse' ? 'quadrant' : 'node'); cx = c.x; cy = c.y;
    }
    const segments: number[] = [];
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const contour of flatten(commands)) {
      const pts = contour.closed ? [...contour.points, contour.points[0]] : contour.points;
      for (let i = 1; i < pts.length && segments.length < MAX_SEGMENTS * 4; i++) segments.push(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
      for (const p of pts) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
    }
    if (segments.length && Number.isFinite(x1)) { add((x1 + x2) / 2, (y1 + y2) / 2, 'center'); entry = { id: o.id, points, segments, x1, y1, x2, y2 }; }
  } catch { entry = null; }
  cache.set(o, entry);
  return entry;
}
/** A página como alvo: cantos, meio dos lados, centro e as quatro bordas. */
export function pageEntry(width: number, height: number): SnapEntry {
  const points: Snap[] = [{ x: 0, y: 0, kind: 'page' }, { x: width, y: 0, kind: 'page' }, { x: width, y: height, kind: 'page' }, { x: 0, y: height, kind: 'page' },
    { x: width / 2, y: 0, kind: 'page' }, { x: width, y: height / 2, kind: 'page' }, { x: width / 2, y: height, kind: 'page' }, { x: 0, y: height / 2, kind: 'page' }, { x: width / 2, y: height / 2, kind: 'page' }];
  return { id: '__page', points, segments: [0, 0, width, 0, width, 0, width, height, width, height, 0, height, 0, height, 0, 0], x1: 0, y1: 0, x2: width, y2: height };
}
export interface SnapOptions { threshold: number; ignore?: ReadonlySet<string>; skip?: (o: VectorObject) => boolean }
/** Alvos do documento (visíveis, fora os ignorados) mais a página. */
export function snapEntries(objects: VectorObject[], page: { width: number; height: number }, options: Pick<SnapOptions, 'ignore' | 'skip'> = {}): SnapEntry[] {
  const out: SnapEntry[] = [pageEntry(page.width, page.height)];
  for (const o of objects) {
    if (options.ignore?.has(o.id) || options.skip?.(o)) continue;
    const e = snapEntry(o); if (e) out.push(e);
  }
  return out;
}
const rank: Record<SnapKind, number> = { node: 0, page: 0, quadrant: 0, cross: 0.5, center: 1, mid: 1, edge: 2 };
/**
 * O encaixe mais forte perto de `p` (distância até `threshold`): nó/canto antes de meio e centro, e estes antes da borda.
 * Dentro do mesmo tipo vale o mais perto. `null` se nada está ao alcance.
 */
export function snapToEntries(p: { x: number; y: number }, entries: SnapEntry[], threshold: number): Snap | null {
  let best: (Snap & { d: number }) | null = null;
  const better = (kind: SnapKind, d: number) => !best || rank[kind] < rank[best.kind] || (rank[kind] === rank[best.kind] && d < best.d);
  for (const e of entries) {
    if (p.x < e.x1 - threshold || p.x > e.x2 + threshold || p.y < e.y1 - threshold || p.y > e.y2 + threshold) continue;
    for (const q of e.points) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= threshold && better(q.kind, d)) best = { ...q, d }; }
    if (best && rank[best.kind] < 2 && best.d <= threshold) continue;
    const s = e.segments;
    for (let i = 0; i < s.length; i += 4) {
      const ax = s[i], ay = s[i + 1], dx = s[i + 2] - ax, dy = s[i + 3] - ay, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / l)) : 0, x = ax + dx * t, y = ay + dy * t, d = Math.hypot(x - p.x, y - p.y);
      if (d <= threshold && better('edge', d)) best = { x, y, kind: 'edge', d };
    }
  }
  // Interseção: onde dois lados de contornos se cruzam perto do ponteiro (só se não há nó, quadrante ou canto mais forte).
  if (!best || rank[best.kind] > rank.cross) {
    const cross = nearestCrossing(p, entries, threshold);
    if (cross && better('cross', cross.d)) best = { ...cross, kind: 'cross' };
  }
  return best && { x: best.x, y: best.y, kind: best.kind };
}
const MAX_NEAR = 60;
function nearestCrossing(p: { x: number; y: number }, entries: SnapEntry[], threshold: number): { x: number; y: number; d: number } | null {
  const near: { e: number; i: number; ax: number; ay: number; bx: number; by: number }[] = [];
  for (let k = 0; k < entries.length && near.length < MAX_NEAR; k++) {
    const e = entries[k];
    if (p.x < e.x1 - threshold || p.x > e.x2 + threshold || p.y < e.y1 - threshold || p.y > e.y2 + threshold) continue;
    const s = e.segments;
    for (let i = 0; i < s.length && near.length < MAX_NEAR; i += 4) {
      const ax = s[i], ay = s[i + 1], bx = s[i + 2], by = s[i + 3], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / l)) : 0;
      if (Math.hypot(ax + dx * t - p.x, ay + dy * t - p.y) <= threshold) near.push({ e: k, i: i / 4, ax, ay, bx, by });
    }
  }
  let best: { x: number; y: number; d: number } | null = null;
  for (let a = 0; a < near.length; a++) for (let b = a + 1; b < near.length; b++) {
    const u = near[a], v = near[b];
    // Lados vizinhos do mesmo contorno se encontram num vértice (isso é nó, não cruzamento).
    if (u.e === v.e && Math.abs(u.i - v.i) <= 1) continue;
    const rx = u.bx - u.ax, ry = u.by - u.ay, sx = v.bx - v.ax, sy = v.by - v.ay, den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((v.ax - u.ax) * sy - (v.ay - u.ay) * sx) / den, w = ((v.ax - u.ax) * ry - (v.ay - u.ay) * rx) / den;
    if (t < 0 || t > 1 || w < 0 || w > 1) continue;
    const x = u.ax + rx * t, y = u.ay + ry * t, d = Math.hypot(x - p.x, y - p.y);
    if (d <= threshold && (!best || d < best.d)) best = { x, y, d };
  }
  return best;
}
/** Guia de alinhamento: o ponteiro fica na mesma linha (vertical ou horizontal) de um ponto de outro objeto. */
export interface AlignHit { x: number | null; y: number | null; fromX: Snap | null; fromY: Snap | null }
export function alignWith(p: { x: number; y: number }, entries: SnapEntry[], threshold: number): AlignHit | null {
  let bx: { d: number; q: Snap } | null = null, by: { d: number; q: Snap } | null = null;
  for (const e of entries) for (const q of e.points) {
    if (q.kind === 'mid') continue;
    const dx = Math.abs(q.x - p.x), dy = Math.abs(q.y - p.y);
    if (dx <= threshold && (!bx || dx < bx.d)) bx = { d: dx, q };
    if (dy <= threshold && (!by || dy < by.d)) by = { d: dy, q };
  }
  return bx || by ? { x: bx ? bx.q.x : null, y: by ? by.q.y : null, fromX: bx?.q ?? null, fromY: by?.q ?? null } : null;
}
