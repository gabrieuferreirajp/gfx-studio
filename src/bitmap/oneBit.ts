import type { Pixels } from './bitmapEffects.ts';

/**
 * Bitmaps › Modo › Preto e branco (1 bit), para gravação a laser (como no TraceDraw/CorelDRAW). Cada pixel vira
 * preto ou branco; pontilhados (dithering) imitam os tons de cinza com pontos. A transparência é composta sobre
 * branco (o laser não tem transparência); pixels totalmente transparentes continuam transparentes.
 */
export type OneBitMethod = 'lineArt' | 'ordered' | 'halftone' | 'floyd' | 'jarvis' | 'stucki';
export type HalftoneShape = 'round' | 'line' | 'square';
export interface OneBitParams {
  method: OneBitMethod;
  /** 0–100 (padrão 50): soma (intensidade − 50)·2,55 ao cinza; mais intensidade, imagem mais clara. */
  intensity?: number;
  /** Arte de linha: cinza a partir deste valor vira branco (padrão 128). */
  threshold?: number;
  shape?: HalftoneShape;
  /** Ângulo da retícula em graus (padrão 45). */
  angle?: number;
  /** Linhas por polegada da retícula (padrão 60). */
  lpi?: number;
  /** Pixels por polegada da imagem (para o tamanho da célula do meio-tom; padrão 300). */
  dpi?: number;
}
export const oneBitLabels: Record<OneBitMethod, string> = { lineArt: 'Arte de linha', ordered: 'Ordenado (Bayer 8×8)', halftone: 'Meio-tom', floyd: 'Floyd-Steinberg', jarvis: 'Jarvis', stucki: 'Stucki' };
export const halftoneLabels: Record<HalftoneShape, string> = { round: 'Ponto redondo', line: 'Linha', square: 'Ponto quadrado' };
export const oneBitDefaults: Required<Omit<OneBitParams, 'dpi'>> = { method: 'halftone', intensity: 50, threshold: 128, shape: 'round', angle: 45, lpi: 60 };

/** Matriz de Bayer 8×8 (valores 0–63). */
export const BAYER8: number[][] = (() => {
  let m = [[0]];
  for (let n = 1; n < 8; n *= 2) m = [...m.map(r => [...r.map(v => 4 * v), ...r.map(v => 4 * v + 2)]), ...m.map(r => [...r.map(v => 4 * v + 3), ...r.map(v => 4 * v + 1)])];
  return m;
})();
// Difusão de erro: [dx, dy, peso] e divisor.
const kernels: Record<'floyd' | 'jarvis' | 'stucki', [number, [number, number, number][]]> = {
  floyd: [16, [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]]],
  jarvis: [48, [[1, 0, 7], [2, 0, 5], [-2, 1, 3], [-1, 1, 5], [0, 1, 7], [1, 1, 5], [2, 1, 3], [-2, 2, 1], [-1, 2, 3], [0, 2, 5], [1, 2, 3], [2, 2, 1]]],
  stucki: [42, [[1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2], [-2, 2, 1], [-1, 2, 2], [0, 2, 4], [1, 2, 2], [2, 2, 1]]],
};
/** Fração da célula coberta por um círculo de raio r (célula de lado 1 centrada no círculo). */
function circleCoverage(r: number) {
  if (r <= 0.5) return Math.PI * r * r;
  if (r >= Math.SQRT1_2) return 1;
  return Math.PI * r * r - 4 * (r * r * Math.acos(0.5 / r) - 0.5 * Math.sqrt(r * r - 0.25));
}
/** Cinza (0–255) de cada pixel, composto sobre branco e com a intensidade aplicada. */
export function grayOf(src: Pixels, intensity = 50): Float32Array {
  const d = src.data, out = new Float32Array(src.width * src.height), add = (intensity - 50) * 2.55;
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    const a = d[i + 3] / 255, g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    out[j] = Math.max(0, Math.min(255, g * a + 255 * (1 - a) + add));
  }
  return out;
}
/** Converte em preto e branco de 1 bit; devolve pixels novos (0 ou 255 em R, G e B). */
export function convertOneBit(src: Pixels, params: OneBitParams): Pixels {
  const { width: w, height: h } = src, p = { ...oneBitDefaults, ...params }, gray = grayOf(src, p.intensity), bits = new Uint8Array(w * h);
  if (p.method === 'lineArt') for (let j = 0; j < bits.length; j++) bits[j] = gray[j] >= p.threshold ? 1 : 0;
  else if (p.method === 'ordered') { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bits[y * w + x] = gray[y * w + x] >= 4 * BAYER8[y & 7][x & 7] + 2 ? 1 : 0; }
  else if (p.method === 'halftone') {
    // Célula da retícula em pixels (dpi/lpi), girada pelo ângulo; o ponto cobre a fração escura da célula.
    const cell = Math.max(2, (params.dpi ?? 300) / Math.max(1, p.lpi)), a = p.angle * Math.PI / 180, cos = Math.cos(a) / cell, sin = Math.sin(a) / cell;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * cos + (y + 0.5) * sin, v = -(x + 0.5) * sin + (y + 0.5) * cos, fu = u - Math.floor(u) - 0.5, fv = v - Math.floor(v) - 0.5;
      const rank = p.shape === 'line' ? 2 * Math.abs(fv) : p.shape === 'square' ? (2 * Math.max(Math.abs(fu), Math.abs(fv))) ** 2 : circleCoverage(Math.hypot(fu, fv));
      const dark = 1 - gray[y * w + x] / 255;
      bits[y * w + x] = rank < dark ? 0 : 1;
    }
  } else {
    const [div, taps] = kernels[p.method], err = Float32Array.from(gray);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const j = y * w + x, old = err[j], bit = old >= 128 ? 1 : 0, e = (old - bit * 255) / div; bits[j] = bit;
      if (e) for (const [dx, dy, k] of taps) { const xx = x + dx, yy = y + dy; if (xx >= 0 && xx < w && yy < h) err[yy * w + xx] += e * k; }
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let j = 0, i = 0; j < bits.length; j++, i += 4) { const v = bits[j] * 255; out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = src.data[i + 3] === 0 ? 0 : 255; }
  return { width: w, height: h, data: out };
}
/** Resolução efetiva do bitmap (pixels por polegada) no tamanho em que aparece no documento (96 px = 1 pol). */
export const effectiveDpi = (pixelWidth: number, docWidth: number) => docWidth > 0 ? pixelWidth * 96 / docWidth : 96;
