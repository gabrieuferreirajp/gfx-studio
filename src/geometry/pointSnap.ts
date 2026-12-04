import type { PathCommand, VectorObject } from '../document/model.ts';
import { worldCommands } from './worldGeometry.ts';
import { flatten } from '../io/exporters.ts';

/**
 * Encaixe de pontos em objetos (como "Alinhar a › Objetos" do CorelDRAW e do TraceDraw): ao desenhar ou editar nós,
 * o ponteiro é puxado para o nó, o meio de um lado, o centro ou a borda de outro objeto e para a página, e o editor
 * mostra o que encostou. Cada objeto guarda os seus pontos (por identidade, como o resto do editor): só o objeto que
 * mudou é recalculado enquanto se arrasta.
 */
export type SnapKind = 'node' | 'mid' | 'center' | 'edge' | 'page';
export interface Snap { x: number; y: number; kind: SnapKind }
export interface SnapEntry { id: string; points: Snap[]; segments: number[]; x1: number; y1: number; x2: number; y2: number }
/** Nome de cada tipo de encaixe, como aparece junto ao ponteiro. */
export const snapLabels: Record<SnapKind, string> = { node: 'Nó', mid: 'Meio', center: 'Centro', edge: 'Borda', page: 'Página' };
const MAX_SEGMENTS = 20000;
const cache = new WeakMap<VectorObject, SnapEntry | null>();

/** Pontos e lados de um objeto, em coordenadas do documento (retângulo, elipse, curva, bitmap e a caixa do texto). */
export function snapEntry(o: VectorObject): SnapEntry | null {
  const hit = cache.get(o);
  if (hit !== undefined) return hit;
  let entry: SnapEntry | null = null;
  try {
    const commands: PathCommand[] = worldCommands(o.type === 'text' ? { ...o, type: 'rectangle' } : o);
    const points: Snap[] = [], seen = new Set<string>();
    const add = (x: number, y: number, kind: SnapKind) => { const key = `${kind}:${x.toFixed(3)}:${y.toFixed(3)}`; if (!seen.has(key)) { seen.add(key); points.push({ x, y, kind }); } };
    let cx = 0, cy = 0, sx = 0, sy = 0, curves = 0;
    for (const c of commands) {
      if (c.type === 'M') { cx = sx = c.x; cy = sy = c.y; add(cx, cy, 'node'); continue; }
      if (c.type === 'Z') { if (Math.hypot(cx - sx, cy - sy) > 1e-6) add((cx + sx) / 2, (cy + sy) / 2, 'mid'); cx = sx; cy = sy; continue; }
      if (c.type === 'L') add((cx + c.x) / 2, (cy + c.y) / 2, 'mid');
      // A elipse tem 16 arcos: só os quatro pontos cardeais são nós de verdade.
      else if (o.type === 'ellipse' && ++curves % 4 !== 0) { cx = c.x; cy = c.y; continue; }
      add(c.x, c.y, 'node'); cx = c.x; cy = c.y;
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
const rank: Record<SnapKind, number> = { node: 0, page: 0, center: 1, mid: 1, edge: 2 };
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
  return best && { x: best.x, y: best.y, kind: best.kind };
}
