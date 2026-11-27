import type { Pixels } from './bitmapEffects.ts';

/**
 * Filtros de desfoque do Photoshop (Filtro › Desfoque), aplicados aos pixels de um bitmap. As distâncias são em pixels
 * do bitmap; `scale` reduz tudo na pré-visualização (imagem menor). As somas usam cores pré-multiplicadas pelo alfa,
 * para bordas transparentes não escurecerem; as bordas da imagem se repetem (como no Photoshop).
 */
export type BlurKind = 'blur' | 'box' | 'shape' | 'lens' | 'motion' | 'surface' | 'gaussian' | 'smart' | 'more' | 'radial' | 'average';
export const blurLabels: Record<BlurKind, string> = { blur: 'Desfoque', box: 'Desfoque de caixa', shape: 'Desfoque de forma', lens: 'Desfoque de lente', motion: 'Desfoque de movimento', surface: 'Desfoque de superfície', gaussian: 'Desfoque gaussiano', smart: 'Desfoque inteligente', more: 'Desfoque maior', radial: 'Desfoque radial', average: 'Média' };
/** Ordem do menu do Photoshop. */
export const blurOrder: BlurKind[] = ['blur', 'box', 'shape', 'lens', 'motion', 'surface', 'gaussian', 'smart', 'more', 'radial', 'average'];
/** Sem janela de ajuste: aplicados direto, como no Photoshop. */
export const instantBlurs: BlurKind[] = ['blur', 'more', 'average'];
export const blurShapes = { circle: 'Círculo', square: 'Quadrado', diamond: 'Losango', triangle: 'Triângulo', hexagon: 'Hexágono', star: 'Estrela', heart: 'Coração', ring: 'Anel', cross: 'Cruz' } as const;
export type BlurShape = keyof typeof blurShapes;
export interface BlurParams {
  radius?: number; angle?: number; distance?: number; threshold?: number; shape?: BlurShape;
  quality?: 'low' | 'medium' | 'high'; mode?: 'normal' | 'edges' | 'overlay';
  amount?: number; method?: 'spin' | 'zoom'; radialQuality?: 'draft' | 'good' | 'best'; centerX?: number; centerY?: number;
  irisSides?: number; curvature?: number; rotation?: number; brightness?: number; specularThreshold?: number;
  noise?: number; noiseKind?: 'uniform' | 'gaussian'; monochrome?: boolean;
}
/** Valores iniciais das janelas (os mesmos do Photoshop). */
export const blurDefaults: Record<BlurKind, BlurParams> = {
  blur: {}, more: {}, average: {},
  box: { radius: 10 }, gaussian: { radius: 5 }, motion: { angle: 0, distance: 10 }, surface: { radius: 5, threshold: 15 },
  smart: { radius: 3, threshold: 25, quality: 'low', mode: 'normal' }, shape: { radius: 15, shape: 'circle' },
  radial: { amount: 10, method: 'spin', radialQuality: 'good', centerX: 0.5, centerY: 0.5 },
  lens: { irisSides: 6, radius: 15, curvature: 0, rotation: 0, brightness: 0, specularThreshold: 255, noise: 0, noiseKind: 'uniform', monochrome: false },
};
type Img = { w: number; h: number; c: Float32Array };
const clampI = (v: number, max: number) => v < 0 ? 0 : v > max ? max : v;
/** RGBA 0–255 → floats pré-multiplicados. */
function toImg(p: Pixels): Img {
  const c = new Float32Array(p.data.length);
  for (let i = 0; i < c.length; i += 4) { const a = p.data[i + 3] / 255; c[i] = p.data[i] * a; c[i + 1] = p.data[i + 1] * a; c[i + 2] = p.data[i + 2] * a; c[i + 3] = p.data[i + 3]; }
  return { w: p.width, h: p.height, c };
}
function fromImg(img: Img): Pixels {
  const data = new Uint8ClampedArray(img.c.length);
  for (let i = 0; i < data.length; i += 4) { const a = img.c[i + 3], k = a > 0 ? 255 / a : 0; data[i] = img.c[i] * k; data[i + 1] = img.c[i + 1] * k; data[i + 2] = img.c[i + 2] * k; data[i + 3] = a; }
  return { width: img.w, height: img.h, data };
}
/** Desfoque de caixa separável (soma corrida, O(n) para qualquer raio). */
function boxPass(src: Float32Array, w: number, h: number, r: number, horizontal: boolean): Float32Array {
  const out = new Float32Array(src.length), n = horizontal ? w : h, lines = horizontal ? h : w, size = 2 * r + 1;
  const at = (line: number, i: number) => (horizontal ? line * w + clampI(i, w - 1) : clampI(i, h - 1) * w + line) * 4;
  for (let line = 0; line < lines; line++) {
    const sum = [0, 0, 0, 0];
    for (let i = -r; i <= r; i++) { const k = at(line, i); for (let c = 0; c < 4; c++) sum[c] += src[k + c]; }
    for (let i = 0; i < n; i++) {
      const o = at(line, i); for (let c = 0; c < 4; c++) out[o + c] = sum[c] / size;
      const add = at(line, i + r + 1), sub = at(line, i - r); for (let c = 0; c < 4; c++) sum[c] += src[add + c] - src[sub + c];
    }
  }
  return out;
}
function boxBlur(img: Img, radius: number): Img {
  const r = Math.max(0, Math.round(radius)); if (!r) return img;
  return { ...img, c: boxPass(boxPass(img.c, img.w, img.h, r, true), img.w, img.h, r, false) };
}
/** Gaussiano por três desfoques de caixa (aproximação clássica, erro visual desprezível). */
function gaussian(img: Img, sigma: number): Img {
  if (sigma < 0.2) return img;
  const n = 3, ideal = Math.sqrt(12 * sigma * sigma / n + 1); let wl = Math.floor(ideal); if (wl % 2 === 0) wl--;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  let out = img;
  for (let i = 0; i < n; i++) { const size = i < m ? wl : wl + 2; out = boxBlur(out, (size - 1) / 2); }
  // Raios menores que 1: mistura com o original para manter a suavidade proporcional.
  if (sigma < 1) { const t = sigma, c = new Float32Array(img.c.length); for (let i = 0; i < c.length; i++) c[i] = img.c[i] * (1 - t) + out.c[i] * t; return { ...img, c }; }
  return out;
}
/** Pertence à forma? (coordenadas −1…1). */
function insideShape(shape: BlurShape, x: number, y: number): boolean {
  const d = Math.hypot(x, y), a = Math.atan2(y, x);
  switch (shape) {
    case 'square': return Math.abs(x) <= 1 && Math.abs(y) <= 1;
    case 'diamond': return Math.abs(x) + Math.abs(y) <= 1;
    case 'triangle': return y <= 0.75 && y >= -1 + 0 && Math.abs(x) <= (y + 1) / 1.75 * 1;
    case 'hexagon': return d <= polygonRadius(6, a, Math.PI / 6);
    case 'star': { const k = (Math.cos(5 * (a + Math.PI / 2)) + 1) / 2; return d <= 0.45 + 0.55 * k * k; }
    case 'heart': { const X = x * 1.15, Y = -y * 1.15 + 0.25; return (X * X + Y * Y - 1) ** 3 - X * X * Y * Y * Y <= 0; }
    case 'ring': return d <= 1 && d >= 0.6;
    case 'cross': return (Math.abs(x) <= 0.3 && Math.abs(y) <= 1) || (Math.abs(y) <= 0.3 && Math.abs(x) <= 1);
    default: return d <= 1;
  }
}
/** Raio (0–1) da borda de um polígono regular na direção `a`. */
function polygonRadius(sides: number, a: number, rotation: number): number {
  const seg = 2 * Math.PI / sides, t = ((a - rotation) % seg + seg) % seg - seg / 2;
  return Math.cos(Math.PI / sides) / Math.cos(t);
}
type KernelRow = { dy: number; spans: [number, number][]; weight: number };
/** Linhas do núcleo (no máximo 64 linhas amostradas: raios grandes continuam rápidos). */
function kernelRows(radius: number, inside: (x: number, y: number) => boolean): KernelRow[] {
  const r = Math.max(1, Math.round(radius)), step = Math.max(1, Math.ceil((2 * r + 1) / 64)), rows: KernelRow[] = [];
  for (let dy = -r; dy <= r; dy += step) {
    const spans: [number, number][] = []; let start: number | null = null;
    for (let dx = -r; dx <= r + 1; dx++) { const on = dx <= r && inside(dx / r, dy / r); if (on && start === null) start = dx; if (!on && start !== null) { spans.push([start, dx - 1]); start = null; } }
    if (spans.length) rows.push({ dy, spans, weight: step });
  }
  return rows;
}
/** Convolução por um núcleo binário em faixas, com somas acumuladas por linha (forma e lente). */
function spanConvolve(img: Img, rows: KernelRow[]): Img {
  const { w, h } = img, out = new Float32Array(img.c.length), prefix = new Float64Array((w + 1) * 4);
  let total = 0; for (const row of rows) for (const [a, b] of row.spans) total += (b - a + 1) * row.weight;
  if (!total) return img;
  const acc = new Float64Array(w * 4);
  for (let y = 0; y < h; y++) {
    acc.fill(0);
    for (const row of rows) {
      const yy = clampI(y + row.dy, h - 1), base = yy * w * 4;
      for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) prefix[(x + 1) * 4 + c] = prefix[x * 4 + c] + img.c[base + x * 4 + c];
      for (let x = 0; x < w; x++) for (const [a, b] of row.spans) {
        // Parte dentro da imagem pela soma acumulada; trechos fora repetem o pixel da borda.
        const x1 = x + a, x2 = x + b, lo = Math.max(x1, 0), hi = Math.min(x2, w - 1), left = Math.max(0, Math.min(x2, -1) - x1 + 1), right = Math.max(0, x2 - Math.max(x1, w) + 1);
        for (let c = 0; c < 4; c++) {
          let s = lo <= hi ? prefix[(hi + 1) * 4 + c] - prefix[lo * 4 + c] : 0;
          if (left) s += left * img.c[base + c];
          if (right) s += right * img.c[base + (w - 1) * 4 + c];
          acc[x * 4 + c] += s * row.weight;
        }
      }
    }
    for (let i = 0; i < w * 4; i++) out[y * w * 4 + i] = acc[i] / total;
  }
  return { ...img, c: out };
}
/** Amostra bilinear com bordas repetidas. */
function sampleInto(img: Img, x: number, y: number, into: Float64Array) {
  const { w, h, c } = img; x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
  for (let k = 0; k < 4; k++) into[k] += (c[i00 + k] * (1 - fx) + c[i10 + k] * fx) * (1 - fy) + (c[i01 + k] * (1 - fx) + c[i11 + k] * fx) * fy;
}
function motion(img: Img, angle: number, distance: number): Img {
  if (distance < 1) return img;
  const a = angle * Math.PI / 180, ux = Math.cos(a), uy = -Math.sin(a), n = Math.min(64, Math.ceil(distance)) + 1, out = new Float32Array(img.c.length), acc = new Float64Array(4);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    acc.fill(0);
    for (let s = 0; s < n; s++) { const t = (s / (n - 1) - 0.5) * distance; sampleInto(img, x + ux * t, y + uy * t, acc); }
    const o = (y * img.w + x) * 4; for (let k = 0; k < 4; k++) out[o + k] = acc[k] / n;
  }
  return { ...img, c: out };
}
function radial(img: Img, p: BlurParams): Img {
  const amount = Math.max(1, Math.min(100, p.amount ?? 10)), n = p.radialQuality === 'draft' ? 10 : p.radialQuality === 'best' ? 48 : 24;
  const cx = (p.centerX ?? 0.5) * img.w, cy = (p.centerY ?? 0.5) * img.h, out = new Float32Array(img.c.length), acc = new Float64Array(4);
  // Rascunho tem o granulado do Photoshop (amostras deslocadas ao acaso); Bom e Ótimo são suaves.
  let seed = 12345; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const spin = amount * 0.7 * Math.PI / 180, zoom = amount / 100 * 0.6;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    acc.fill(0); const dx = x - cx, dy = y - cy;
    for (let s = 0; s < n; s++) {
      const t = (s + (p.radialQuality === 'draft' ? rand() : 0.5)) / n - 0.5;
      if (p.method === 'zoom') { const k = 1 - zoom * (t + 0.5); sampleInto(img, cx + dx * k, cy + dy * k, acc); }
      else { const a = spin * t, cs = Math.cos(a), sn = Math.sin(a); sampleInto(img, cx + dx * cs - dy * sn, cy + dx * sn + dy * cs, acc); }
    }
    const o = (y * img.w + x) * 4; for (let k = 0; k < 4; k++) out[o + k] = acc[k] / n;
  }
  return { ...img, c: out };
}
const lum = (c: Float32Array, i: number) => { const a = c[i + 3]; if (a <= 0) return 0; const k = 255 / a; return (0.299 * c[i] + 0.587 * c[i + 1] + 0.114 * c[i + 2]) * k; };
/** Superfície e inteligente: média só dos vizinhos parecidos (preserva as arestas). Até 13×13 amostras. */
function edgePreserving(img: Img, radius: number, threshold: number, falloff: boolean, maxSamples: number): Img {
  const { w, h, c } = img, r = Math.max(1, Math.round(radius)), step = Math.max(1, Math.ceil((2 * r + 1) / maxSamples)), out = new Float32Array(c.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, l0 = lum(c, o); let sw = 0; const s = [0, 0, 0, 0];
    for (let dy = -r; dy <= r; dy += step) for (let dx = -r; dx <= r; dx += step) {
      if (dx * dx + dy * dy > r * r) continue;
      const i = (clampI(y + dy, h - 1) * w + clampI(x + dx, w - 1)) * 4, diff = Math.abs(lum(c, i) - l0);
      const wt = falloff ? Math.max(0, 1 - diff / (2.5 * threshold)) : diff <= threshold ? 1 : 0;
      if (!wt) continue; sw += wt; for (let k = 0; k < 4; k++) s[k] += c[i + k] * wt;
    }
    for (let k = 0; k < 4; k++) out[o + k] = sw ? s[k] / sw : c[o + k];
  }
  return { ...img, c: out };
}
function smart(img: Img, p: BlurParams): Img {
  const threshold = Math.max(0.1, Math.min(100, p.threshold ?? 25)) * 2.55, samples = p.quality === 'high' ? 13 : p.quality === 'medium' ? 9 : 5;
  if (p.mode !== 'edges' && p.mode !== 'overlay') return edgePreserving(img, p.radius ?? 3, threshold, false, samples);
  // Arestas (Photoshop): branco onde a diferença entre vizinhos passa do limiar; "somente arestas" sobre preto.
  const base = p.mode === 'overlay' ? edgePreserving(img, p.radius ?? 3, threshold, false, samples) : null, { w, h, c } = img, out = new Float32Array(c.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, l = lum(c, o), right = lum(c, (y * w + clampI(x + 1, w - 1)) * 4), down = lum(c, (clampI(y + 1, h - 1) * w + x) * 4);
    const edge = Math.max(Math.abs(l - right), Math.abs(l - down)) > threshold, a = c[o + 3];
    if (edge) { out[o] = out[o + 1] = out[o + 2] = a; out[o + 3] = a; }
    else if (base) for (let k = 0; k < 4; k++) out[o + k] = base.c[o + k];
    else { out[o] = out[o + 1] = out[o + 2] = 0; out[o + 3] = a; }
  }
  return { ...img, c: out };
}
function lens(img: Img, p: BlurParams): Img {
  const radius = Math.max(0, Math.min(100, p.radius ?? 15)); let work = img;
  // Realce especular: pixels acima do limiar ficam mais fortes antes do desfoque (os "bokeh" claros).
  const bright = (p.brightness ?? 0) / 100 * 4, limit = p.specularThreshold ?? 255;
  if (bright > 0 && limit < 255) { const c = new Float32Array(img.c); for (let i = 0; i < c.length; i += 4) if (lum(c, i) >= limit) for (let k = 0; k < 3; k++) c[i + k] *= 1 + bright; work = { ...img, c }; }
  const sides = Math.max(3, Math.min(8, Math.round(p.irisSides ?? 6))), curve = (p.curvature ?? 0) / 100, rot = (p.rotation ?? 0) * Math.PI / 180;
  let out = radius >= 1 ? spanConvolve(work, kernelRows(radius, (x, y) => { const d = Math.hypot(x, y); return d <= (1 - curve) * polygonRadius(sides, Math.atan2(y, x), rot - Math.PI / 2) + curve; })) : work;
  const amount = (p.noise ?? 0) / 100 * 255 * 0.5;
  if (amount > 0) {
    let seed = 99; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const noise = () => p.noiseKind === 'gaussian' ? (rand() + rand() + rand() - 1.5) * 1.15 : rand() * 2 - 1, c = new Float32Array(out.c);
    for (let i = 0; i < c.length; i += 4) { const a = c[i + 3] / 255, mono = noise(); for (let k = 0; k < 3; k++) c[i + k] = Math.max(0, Math.min(c[i + 3], c[i + k] + (p.monochrome ? mono : noise()) * amount * a)); }
    out = { ...out, c };
  }
  return out;
}
function average(img: Img): Img {
  let r = 0, g = 0, b = 0, a = 0;
  for (let i = 0; i < img.c.length; i += 4) { r += img.c[i]; g += img.c[i + 1]; b += img.c[i + 2]; a += img.c[i + 3]; }
  if (!a) return img;
  const c = new Float32Array(img.c.length), k = 255 / a;
  for (let i = 0; i < c.length; i += 4) { const al = img.c[i + 3] / 255; c[i] = r * k * al; c[i + 1] = g * k * al; c[i + 2] = b * k * al; c[i + 3] = img.c[i + 3]; }
  return { ...img, c };
}
/** Aplica o desfoque; `scale` (< 1 na pré-visualização) encolhe raios e distâncias na mesma proporção da imagem. */
export function applyBlur(pixels: Pixels, kind: BlurKind, params: BlurParams = {}, scale = 1): Pixels {
  const p = { ...blurDefaults[kind], ...params }, img = toImg(pixels), s = (v: number) => v * scale;
  let out: Img;
  switch (kind) {
    case 'blur': out = gaussian(img, s(0.8)); break;
    case 'more': out = gaussian(img, s(2.2)); break;
    case 'average': out = average(img); break;
    case 'box': out = boxBlur(img, s(p.radius ?? 10)); break;
    case 'gaussian': out = gaussian(img, s(p.radius ?? 5)); break;
    case 'motion': out = motion(img, p.angle ?? 0, s(p.distance ?? 10)); break;
    case 'radial': out = radial(img, p); break;
    case 'surface': out = edgePreserving(img, s(p.radius ?? 5), p.threshold ?? 15, true, 13); break;
    case 'smart': out = smart(img, { ...p, radius: s(p.radius ?? 3) }); break;
    case 'shape': { const shape = p.shape ?? 'circle', r = s(p.radius ?? 15); out = r >= 1 ? spanConvolve(img, kernelRows(r, (x, y) => insideShape(shape, x, y))) : img; break; }
    case 'lens': out = lens(img, { ...p, radius: s(p.radius ?? 15) }); break;
  }
  return fromImg(out);
}
/** Quanto o desfoque espalha para fora (px do bitmap): margem transparente ao converter vetores em bitmap. */
export function blurSpread(kind: BlurKind, params: BlurParams = {}): number {
  const p = { ...blurDefaults[kind], ...params };
  switch (kind) {
    case 'blur': return 3; case 'more': return 8; case 'box': return p.radius ?? 10; case 'gaussian': return 3 * (p.radius ?? 5);
    case 'motion': return (p.distance ?? 10) / 2; case 'shape': case 'lens': return p.radius ?? 15; default: return 0;
  }
}
