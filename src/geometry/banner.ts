import type { DocumentPage, Guideline, Layer, VectorDocument, VectorObject } from '../document/model.ts';
import { DEFAULT_LAYER, activeLayerId, newLayer } from '../document/layers.ts';
import { activePage, pageList } from '../document/pages.ts';
import type { Pixels } from '../bitmap/bitmapEffects.ts';
import { applyMatrix, translate, type Bounds } from './objectTransforms.ts';
import type { Point } from './pathGeometry.ts';

/**
 * Ferramentas › Configurar banner (bainha e ilhós), como "Banner Hems and Eyelets" do TraceDraw. Medidas em px do
 * documento (96 por polegada). A página passa a ser a borda da bainha (área final + bainha); o desenho não sai do lugar
 * em relação à borda acabada.
 */
export type HemKind = 'stretch' | 'mirror' | 'solid';
export type EyeletEdge = 'corners' | 'top' | 'bottom' | 'left' | 'right';
export interface BannerOptions {
  source: 'page' | 'selection';
  /** Tamanho final (borda acabada), centrado na origem; ausente = o tamanho da origem. */
  finished?: { width: number; height: number };
  hem?: { kind: HemKind; size: number; color: string };
  eyelets?: { diameter: number; inset: number; mode: 'spacing' | 'count'; spacing: number; count: number; edges: Record<EyeletEdge, boolean>; dot: boolean };
  /** Guias de acabamento com a margem da área segura. */
  guides?: { safe: number };
}
const MM = 96 / 25.4;
export const HAIRLINE = 0.076 * MM;
export const DOT = 1.5875 * MM;
/** Padrões do TraceDraw: bainha de 25,4 mm esticada, ilhós de 19,05 mm a 12,7 mm da borda acabada, até 609,6 mm entre eles. */
export const bannerDefaults = (): BannerOptions => ({
  source: 'page', hem: { kind: 'stretch', size: 25.4 * MM, color: '#ffffff' },
  eyelets: { diameter: 19.05 * MM, inset: 12.7 * MM, mode: 'spacing', spacing: 609.6 * MM, count: 4, edges: { corners: true, top: true, bottom: true, left: true, right: true }, dot: true },
  guides: { safe: 25.4 * MM },
});
export const FINISHED_DEFAULT = { width: 1828.8 * MM, height: 609.6 * MM };

/** Ilhós num lado de comprimento `length` (entre os centros dos cantos), contando os dois cantos. */
export function eyeletCount(length: number, mode: 'spacing' | 'count', spacing: number, count: number) {
  if (length <= 1e-6) return 1;
  // "No máximo" a distância: arredonda para cima (71 pol com no máximo 24 → 4 ilhós a 23,67 pol).
  if (mode === 'spacing') return Math.max(2, Math.ceil(length / Math.max(1e-6, spacing) - 1e-9) + 1);
  return Math.max(2, Math.min(1000, Math.round(count)));
}
/** Centros dos ilhós dentro da borda acabada; `null` quando não cabem (afastamento maior que metade do lado). */
export function eyeletPositions(finished: Bounds, e: NonNullable<BannerOptions['eyelets']>): Point[] | null {
  const { x, y, width: w, height: h } = finished, d = e.inset;
  if (d < 0 || d > w / 2 + 1e-9 || d > h / 2 + 1e-9) return null;
  const lx = w - 2 * d, ly = h - 2 * d, nx = eyeletCount(lx, e.mode, e.spacing, e.count), ny = eyeletCount(ly, e.mode, e.spacing, e.count);
  const x0 = x + d, y0 = y + d, x1 = x + w - d, y1 = y + h - d, at = (a: number, b: number, n: number, i: number) => n < 2 ? (a + b) / 2 : a + (b - a) * i / (n - 1);
  const out: Point[] = [], seen = new Set<string>();
  const add = (p: Point) => { const key = `${p.x.toFixed(3)},${p.y.toFixed(3)}`; if (!seen.has(key)) { seen.add(key); out.push(p); } };
  // Cantos compartilhados pelos dois lados (sem duplicar).
  if (e.edges.corners) for (const p of nx < 2 || ny < 2 ? [] : [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]) add(p);
  const side = (n: number, point: (i: number) => Point) => { if (n < 2) { add(point(0)); return; } for (let i = 1; i < n - 1; i++) add(point(i)); };
  if (e.edges.top) side(nx, i => ({ x: at(x0, x1, nx, i), y: y0 }));
  if (e.edges.bottom) side(nx, i => ({ x: at(x0, x1, nx, i), y: y1 }));
  if (e.edges.left) side(ny, i => ({ x: x0, y: at(y0, y1, ny, i) }));
  if (e.edges.right) side(ny, i => ({ x: x1, y: at(y0, y1, ny, i) }));
  return out;
}
const grow = (b: Bounds, d: number): Bounds => ({ x: b.x - d, y: b.y - d, width: b.width + 2 * d, height: b.height + 2 * d });
export interface BannerLayout { finished: Bounds; outer: Bounds; safe: Bounds | null; eyelets: Point[] | null }
/** Borda acabada, borda da bainha, área segura e ilhós, nas coordenadas atuais do documento. */
export function bannerLayout(source: Bounds, o: BannerOptions): BannerLayout {
  const f = o.finished ? { x: source.x + (source.width - o.finished.width) / 2, y: source.y + (source.height - o.finished.height) / 2, ...o.finished } : source;
  const outer = o.hem ? grow(f, o.hem.size) : f, s = o.guides?.safe ?? 0;
  const safe = o.guides && s * 2 < f.width && s * 2 < f.height ? grow(f, -s) : null;
  return { finished: f, outer, safe, eyelets: o.eyelets ? eyeletPositions(f, o.eyelets) : [] };
}
/**
 * Bainha esticada ou espelhada: estende as bordas do bitmap da área acabada por `pad` pixels de cada lado. O meio fica
 * transparente (o desenho vetorial continua por cima), com 1 pixel de sobreposição para não abrir fresta.
 */
export function extendEdges(src: Pixels, pad: number, kind: 'stretch' | 'mirror'): Pixels {
  const { width: w, height: h } = src, W = w + 2 * pad, H = h + 2 * pad, out = new Uint8ClampedArray(W * H * 4);
  const map = (v: number, n: number) => { if (kind === 'mirror') { const period = 2 * n; v = ((v % period) + period) % period; if (v >= n) v = period - v - 1; } return Math.max(0, Math.min(n - 1, v)); };
  for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
    const x = X - pad, y = Y - pad;
    if (x >= 1 && x < w - 1 && y >= 1 && y < h - 1) continue;
    const i = (Y * W + X) * 4, j = (map(y, h) * w + map(x, w)) * 4;
    out[i] = src.data[j]; out[i + 1] = src.data[j + 1]; out[i + 2] = src.data[j + 2]; out[i + 3] = src.data[j + 3];
  }
  return { width: W, height: H, data: out };
}
const rect = (b: Bounds, name: string, extra: Partial<VectorObject>, uuid: () => string): VectorObject => ({ id: uuid(), type: 'rectangle', name, x: b.x, y: b.y, width: b.width, height: b.height, fill: 'none', ...extra });
const circle = (p: Point, d: number, name: string, extra: Partial<VectorObject>, uuid: () => string): VectorObject => ({ id: uuid(), type: 'ellipse', name, x: p.x - d / 2, y: p.y - d / 2, width: d, height: d, fill: 'none', ...extra });
export interface BannerResult { artboard: { width: number; height: number }; objects: VectorObject[]; pages?: DocumentPage[]; layers: Layer[]; activeLayer: string; guides: Guideline[]; eyelets: number }
/**
 * Monta o banner: desloca o desenho (todas as páginas e as linhas-guia) para a página virar a borda da bainha, cria a
 * camada "Bainha" (imprime, embaixo: bainha e pontos dos ilhós) e a camada "Acabamento" (não imprime, em cima: guias e
 * aros dos ilhós). `hemImage` é o PNG da bainha esticada/espelhada, do tamanho da borda da bainha.
 */
export function applyBanner(doc: VectorDocument, source: Bounds, o: BannerOptions, hemImage?: string, uuid: () => string = () => crypto.randomUUID()): BannerResult {
  const layout = bannerLayout(source, o), dx = -layout.outer.x, dy = -layout.outer.y, m = translate(dx, dy);
  const move = (b: Bounds): Bounds => ({ ...b, x: b.x + dx, y: b.y + dy }), shift = (list: VectorObject[]) => applyMatrix(list, list.map(x => x.id), m);
  const untagged = !doc.layers?.length, base = untagged ? [newLayer('Camada 1', DEFAULT_LAYER)] : doc.layers!;
  const hemLayer = newLayer('Bainha', uuid()), finishLayer: Layer = { ...newLayer('Acabamento', uuid()), printable: false };
  const outer = move(layout.outer), finished = move(layout.finished), printed: VectorObject[] = [], guides: VectorObject[] = [];
  if (o.hem && hemImage && o.hem.kind !== 'solid') printed.push({ id: uuid(), type: 'image', name: o.hem.kind === 'mirror' ? 'Bainha (bordas espelhadas)' : 'Bainha (bordas esticadas)', ...outer, fill: 'none', src: hemImage });
  if (o.hem && o.hem.kind === 'solid') {
    const W = outer.width, H = outer.height, s = o.hem.size;
    printed.push({ id: uuid(), type: 'path', name: 'Bainha (cor sólida)', ...outer, fill: o.hem.color, fillRule: 'evenodd', pathSize: { width: W, height: H },
      commands: [{ type: 'M', x: 0, y: 0 }, { type: 'L', x: W, y: 0 }, { type: 'L', x: W, y: H }, { type: 'L', x: 0, y: H }, { type: 'Z' }, { type: 'M', x: s, y: s }, { type: 'L', x: W - s, y: s }, { type: 'L', x: W - s, y: H - s }, { type: 'L', x: s, y: H - s }, { type: 'Z' }] });
  }
  if (o.guides) {
    printed.push(rect(outer, 'Borda da bainha', {}, uuid));
    guides.push(rect(finished, 'Borda acabada', { stroke: '#ff00ff', strokeWidth: HAIRLINE }, uuid));
    if (layout.safe) guides.push(rect(move(layout.safe), 'Área segura', { stroke: '#0000ff', strokeWidth: HAIRLINE, strokeDash: [20, 12] }, uuid));
  }
  const eyelets = (layout.eyelets ?? []).map(p => ({ x: p.x + dx, y: p.y + dy }));
  for (const p of eyelets) {
    guides.push(circle(p, o.eyelets!.diameter, 'Ilhós', { stroke: '#b8860b', strokeWidth: HAIRLINE }, uuid));
    if (o.eyelets!.dot) printed.push(circle(p, DOT, 'Marca do ilhós', { fill: '#000000' }, uuid));
  }
  const tag = (list: VectorObject[], layer: string) => list.map(x => ({ ...x, layer }));
  const own = shift(untagged ? doc.objects.map(x => ({ ...x, layer: DEFAULT_LAYER })) : doc.objects);
  const objects = [...tag(printed, hemLayer.id), ...own, ...tag(guides, finishLayer.id)];
  const active = activePage(doc), pages = doc.pages ? pageList(doc).map((p, i) => i === active ? { ...p, objects: [] } : { ...p, objects: shift(p.objects) }) : undefined;
  return {
    artboard: { width: outer.width, height: outer.height }, objects, pages, layers: [hemLayer, ...base, finishLayer], activeLayer: activeLayerId(doc),
    guides: (doc.guides ?? []).map(g => ({ ...g, position: g.position + (g.axis === 'x' ? dx : dy) })), eyelets: eyelets.length,
  };
}
