import type { Pixels } from './bitmapTrace.ts';

/**
 * Remover fundo (como "Remover plano de fundo" do Photoshop, para fundos lisos ou de poucas cores): as cores de fundo
 * são estimadas pela borda da imagem; a partir da borda, a área parecida com elas é marcada como fundo (só o que
 * está ligado à borda, ou também ilhas internas da mesma cor). A borda do objeto recebe transparência gradual
 * (anti-serrilhado) e manchas soltas são limpas. Devolve a opacidade de cada pixel (0 = fundo, 255 = objeto).
 */
export interface RemoveBackgroundOptions { tolerance: number; inner: boolean; softness: number }
export const dist = (r: number, g: number, b: number, c: number[]) => { const mr = (r + c[0]) / 2, dr = r - c[0], dg = g - c[1], db = b - c[2]; return Math.sqrt((2 + mr / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mr) / 256) * db * db) / 3; };

/** Cores de fundo: grupos de cor que ocupam boa parte da borda da imagem (até 3). */
export function borderColors(pixels: Pixels): number[][] {
  const { width: w, height: h, data } = pixels, idx: number[] = [];
  for (let x = 0; x < w; x++) idx.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) idx.push(y * w, y * w + w - 1);
  const opaque = idx.filter(i => data[i * 4 + 3] > 16);
  if (!opaque.length) return [];
  const groups: { c: number[]; n: number }[] = [];
  for (const i of opaque) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const hit = groups.find(q => dist(r, g, b, q.c) < 12);
    if (hit) { hit.c = hit.c.map((v, k) => v + ([r, g, b][k] - v) / (hit.n + 1)); hit.n++; } else groups.push({ c: [r, g, b], n: 1 });
  }
  return groups.sort((a, b) => b.n - a.n).filter((g, i) => i === 0 || g.n >= opaque.length * 0.12).slice(0, 3).map(g => g.c);
}
export function removeBackground(pixels: Pixels, options: RemoveBackgroundOptions): Uint8ClampedArray {
  const { width: w, height: h, data } = pixels, n = w * h, alpha = new Uint8ClampedArray(n).fill(255);
  const colors = borderColors(pixels), t = Math.max(1, options.tolerance);
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] <= 16) { d[i] = 0; continue; }
    let m = Infinity; for (const c of colors) m = Math.min(m, dist(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], c)); d[i] = m;
  }
  if (!colors.length) { for (let i = 0; i < n; i++) alpha[i] = data[i * 4 + 3]; return alpha; }
  // Fundo: preenchimento a partir da borda (ou, com "áreas internas", todo pixel parecido).
  const bg = new Uint8Array(n);
  if (options.inner) for (let i = 0; i < n; i++) bg[i] = d[i] < t ? 1 : 0;
  else {
    const stack: number[] = [];
    const seed = (i: number) => { if (!bg[i] && d[i] < t) { bg[i] = 1; stack.push(i); } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (stack.length) { const i = stack.pop()!, x = i % w; if (x > 0) seed(i - 1); if (x < w - 1) seed(i + 1); if (i >= w) seed(i - w); if (i < n - w) seed(i + w); }
  }
  // Manchas: ilhas pequenas de "objeto" no meio do fundo viram fundo.
  const minIsland = Math.max(4, Math.round(n * 0.0004)), seen = new Uint8Array(n), region: number[] = [], stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (bg[s] || seen[s]) continue;
    region.length = 0; stack.push(s); seen[s] = 1;
    while (stack.length) { const i = stack.pop()!; region.push(i); const x = i % w; for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]) if (j >= 0 && !bg[j] && !seen[j]) { seen[j] = 1; stack.push(j); } }
    if (region.length < minIsland) for (const i of region) bg[i] = 1;
  }
  // Borda suave: pixels de fundo encostados no objeto ganham opacidade pela distância de cor (anti-serrilhado).
  for (let i = 0; i < n; i++) {
    if (!bg[i]) { alpha[i] = data[i * 4 + 3]; continue; }
    const x = i % w, near = (x > 0 && !bg[i - 1]) || (x < w - 1 && !bg[i + 1]) || (i >= w && !bg[i - w]) || (i < n - w && !bg[i + w]);
    alpha[i] = near ? Math.round(Math.max(0, Math.min(1, (d[i] - t * 0.45) / (t * 0.55))) * 255) : 0;
  }
  // Suavização extra da borda (média 3×3 repetida), sem mexer no miolo do objeto.
  for (let pass = 0; pass < Math.max(0, Math.min(4, Math.round(options.softness))); pass++) {
    const src = alpha.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, v = src[i];
      if (src[i - 1] === v && src[i + 1] === v && src[i - w] === v && src[i + w] === v) continue;
      let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += src[i + dy * w + dx];
      alpha[i] = Math.round(s / 9);
    }
  }
  return alpha;
}

/** IA (IS-Net): imagem 1024×1024 → entrada do modelo (RGB dividido pelo maior valor, menos a média; canais separados). */
export function aiInput(pixels: Pixels): Float32Array {
  const { width, height, data } = pixels, n = width * height, out = new Float32Array(3 * n), mean = [0.485, 0.456, 0.406];
  let max = 1; for (let i = 0; i < n; i++) max = Math.max(max, data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = data[i * 4 + c] / max - mean[c];
  return out;
}
/**
 * Opacidade a partir da máscara da IA (0–255, já no tamanho da imagem): `edge` (0–100) firma a borda — 0 deixa a
 * transição suave do modelo, valores maiores deixam a borda mais nítida (cabelo e pelos ficam melhores com valor baixo).
 */
export function aiAlpha(mask: Uint8ClampedArray, edge: number): Uint8ClampedArray {
  const lo = Math.max(0, Math.min(0.45, edge / 220)) * 255, hi = 255 - lo, out = new Uint8ClampedArray(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = hi > lo ? Math.round((mask[i] - lo) / (hi - lo) * 255) : mask[i] >= 128 ? 255 : 0;
  return out;
}

/** Espelha na horizontal a entrada do modelo (3 canais × size × size) — usado para rodar a IA duas vezes e tirar a média. */
export function flipInputH(input: Float32Array, size: number): Float32Array {
  const out = new Float32Array(input.length);
  for (let c = 0; c < 3; c++) for (let y = 0; y < size; y++) { const row = c * size * size + y * size; for (let x = 0; x < size; x++) out[row + x] = input[row + size - 1 - x]; }
  return out;
}
/** Espelha na horizontal uma máscara size × size (desfaz o espelhamento da entrada). */
export function flipMaskH(mask: Float32Array, size: number): Float32Array {
  const out = new Float32Array(mask.length);
  for (let y = 0; y < size; y++) { const row = y * size; for (let x = 0; x < size; x++) out[row + x] = mask[row + size - 1 - x]; }
  return out;
}
/** Média de duas máscaras do mesmo tamanho (a IA vê a foto normal e espelhada; onde as duas concordam o resultado é mais seguro). */
export function averageMasks(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length); for (let i = 0; i < out.length; i++) out[i] = (a[i] + b[i]) / 2; return out;
}

/** Média em janela (2r+1)² com somas acumuladas: tempo proporcional ao número de pixels, não ao raio. */
export function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    const row = y * w; let sum = 0;
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / (2 * r + 1);
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / (2 * r + 1);
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}
/**
 * Refina a borda da máscara usando a própria foto como guia (filtro guiado): a máscara da IA é de baixa resolução e
 * fica "borrada"; aqui a transição é puxada para onde a imagem realmente muda de cor (contorno, cabelo, pelos).
 * `strength` 0–100 controla o alcance (0 = não mexe). Devolve a máscara 0–255 no mesmo tamanho.
 */
export function guidedRefine(pixels: Pixels, mask: Uint8ClampedArray, strength: number): Uint8ClampedArray {
  if (strength <= 0) return mask;
  const { width: w, height: h, data } = pixels, n = w * h;
  const r = Math.max(1, Math.round(Math.max(w, h) * 0.0015 + (strength / 100) * Math.max(w, h) * 0.012)), eps = 1e-4;
  const I = new Float32Array(n), P = new Float32Array(n), II = new Float32Array(n), IP = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const g = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255, p = mask[i] / 255;
    I[i] = g; P[i] = p; II[i] = g * g; IP[i] = g * p;
  }
  const mI = boxMean(I, w, h, r), mP = boxMean(P, w, h, r), mII = boxMean(II, w, h, r), mIP = boxMean(IP, w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = mII[i] - mI[i] * mI[i]; a[i] = (mIP[i] - mI[i] * mP[i]) / (v + eps); b[i] = mP[i] - a[i] * mI[i]; }
  const mA = boxMean(a, w, h, r), mB = boxMean(b, w, h, r), out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) out[i] = Math.round(Math.max(0, Math.min(1, mA[i] * I[i] + mB[i])) * 255);
  return out;
}

/* ---------- Segunda passada da IA: o modelo olha de novo só o objeto, com mais pixels sobre ele ---------- */
/** Retângulo em frações (0–1) da imagem ou da máscara. */
export interface FractionRect { x: number; y: number; w: number; h: number }
/** Caixa (frações 0–1) que envolve o que a máscara marca como objeto (`threshold` 0–1), ou `null` se não houver objeto. */
export function maskBounds(mask: Float32Array, size: number, threshold = 0.25): FractionRect | null {
  let x0 = size, y0 = size, x1 = -1, y1 = -1;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (mask[y * size + x] >= threshold) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  return { x: x0 / size, y: y0 / size, w: (x1 + 1 - x0) / size, h: (y1 + 1 - y0) / size };
}
/**
 * Região da segunda passada: a caixa do objeto com margem, dentro da imagem. Devolve `null` quando não compensa:
 * objeto minúsculo (provável ruído) ou que já ocupa quase tudo (ampliar não ganharia pixels).
 */
export function secondPassRect(bounds: FractionRect | null, margin = 0.07, maxCover = 0.7, minCover = 0.004): FractionRect | null {
  if (!bounds || bounds.w * bounds.h < minCover) return null;
  const x0 = Math.max(0, bounds.x - bounds.w * margin), y0 = Math.max(0, bounds.y - bounds.h * margin);
  const x1 = Math.min(1, bounds.x + bounds.w * (1 + margin)), y1 = Math.min(1, bounds.y + bounds.h * (1 + margin));
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  return rect.w * rect.h > maxCover ? null : rect;
}
/** Média (0–1) da máscara `size`×`size` dentro de um retângulo em frações. */
export function meanInRect(mask: Float32Array, size: number, rect: FractionRect): number {
  const x0 = Math.max(0, Math.floor(rect.x * size)), x1 = Math.min(size, Math.ceil((rect.x + rect.w) * size));
  const y0 = Math.max(0, Math.floor(rect.y * size)), y1 = Math.min(size, Math.ceil((rect.y + rect.h) * size));
  let sum = 0, count = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { sum += mask[y * size + x]; count++; }
  return count ? sum / count : 0;
}
/**
 * A segunda passada só vale se concordar com a primeira sobre o tamanho do objeto (ela refina a borda, não troca de
 * objeto): a fração da região ocupada pelo objeto não pode mudar mais que ~30%.
 */
export function agreeSecondPass(first: Float32Array, size: number, rect: FractionRect, second: Float32Array): boolean {
  const a = meanInRect(first, size, rect), b = meanInRect(second, size, { x: 0, y: 0, w: 1, h: 1 });
  return a > 0 && b / a >= 0.75 && b / a <= 1.33;
}
/**
 * Cola a máscara da segunda passada (`size`×`size`, cobre `rect`) sobre a base (w×h, 0–255). Perto da borda do retângulo
 * a mistura é gradual, para não aparecer emenda.
 */
export function mergeSecondPass(base: Uint8ClampedArray, w: number, h: number, second: Float32Array, size: number, rect: FractionRect): Uint8ClampedArray {
  const out = base.slice(), rx0 = Math.round(rect.x * w), ry0 = Math.round(rect.y * h), rx1 = Math.min(w, Math.round((rect.x + rect.w) * w)), ry1 = Math.min(h, Math.round((rect.y + rect.h) * h));
  const rw = rx1 - rx0, rh = ry1 - ry0;
  if (rw < 2 || rh < 2) return out;
  const feather = Math.max(1, Math.min(rw, rh) * 0.06);
  for (let y = ry0; y < ry1; y++) {
    const fy = ((y + 0.5 - ry0) / rh) * size - 0.5, y0 = Math.max(0, Math.min(size - 1, Math.floor(fy))), y1 = Math.min(size - 1, y0 + 1), ty = Math.max(0, Math.min(1, fy - y0));
    for (let x = rx0; x < rx1; x++) {
      const fx = ((x + 0.5 - rx0) / rw) * size - 0.5, x0 = Math.max(0, Math.min(size - 1, Math.floor(fx))), x1 = Math.min(size - 1, x0 + 1), tx = Math.max(0, Math.min(1, fx - x0));
      const top = second[y0 * size + x0] * (1 - tx) + second[y0 * size + x1] * tx, bottom = second[y1 * size + x0] * (1 - tx) + second[y1 * size + x1] * tx;
      const v = (top * (1 - ty) + bottom * ty) * 255, edge = Math.min(x - rx0 + 0.5, rx1 - x - 0.5, y - ry0 + 0.5, ry1 - y - 0.5), k = Math.max(0, Math.min(1, edge / feather)), i = y * w + x;
      out[i] = Math.round(base[i] * (1 - k) + v * k);
    }
  }
  return out;
}

/* ---------- Limpar a cor da borda (como "Descontaminar cores" do Photoshop) ---------- */
/**
 * Na transição objeto→fundo cada pixel mistura a cor do objeto com a do fundo antigo (o contorno claro ou azulado que
 * aparece ao pôr o recorte sobre outro fundo). Estima a cor pura do objeto ao lado (Blur-Fusion, Germer et al. 2021:
 * duas passadas, raio grande e depois pequeno) e troca a cor dos pixels de transição. Só mexe onde a opacidade fica
 * entre 0 e 100%: o miolo do objeto e o fundo oculto continuam como estavam. Devolve RGBA novo (o canal alfa da
 * imagem é mantido). `alpha` é a opacidade 0–255 no mesmo tamanho da imagem.
 */
export function decontaminate(pixels: Pixels, alpha: Uint8ClampedArray): Uint8ClampedArray {
  const { width: w, height: h, data } = pixels, n = w * h, out = new Uint8ClampedArray(data.length);
  out.set(data);
  const A = new Float32Array(n), invA = new Float32Array(n);
  let hasBand = false;
  for (let i = 0; i < n; i++) { const a = alpha[i] / 255; A[i] = a; invA[i] = 1 - a; if (alpha[i] > 0 && alpha[i] < 255) hasBand = true; }
  if (!hasBand) return out;
  const big = Math.max(4, Math.round(Math.max(w, h) * 0.04)), small = Math.max(2, Math.round(Math.max(w, h) * 0.004)), eps = 1e-4;
  // Os canais são independentes: um de cada vez, para gastar menos memória.
  for (let c = 0; c < 3; c++) {
    const I = new Float32Array(n); let F = new Float32Array(n), B = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = data[i * 4 + c]; I[i] = v; F[i] = v; B[i] = v; }
    for (const r of [big, small]) {
      const mA = boxMean(A, w, h, r), mB = boxMean(invA, w, h, r), FA = new Float32Array(n), BA = new Float32Array(n);
      for (let i = 0; i < n; i++) { FA[i] = F[i] * A[i]; BA[i] = B[i] * invA[i]; }
      const mFA = boxMean(FA, w, h, r), mBA = boxMean(BA, w, h, r), nextF = new Float32Array(n), nextB = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const a = A[i], fHat = mA[i] > eps ? mFA[i] / mA[i] : F[i], bHat = mB[i] > eps ? mBA[i] / mB[i] : B[i], residual = I[i] - a * fHat - (1 - a) * bHat;
        nextF[i] = fHat + a * residual; nextB[i] = bHat + (1 - a) * residual;
      }
      F = nextF; B = nextB;
    }
    for (let i = 0; i < n; i++) if (alpha[i] > 0 && alpha[i] < 255) out[i * 4 + c] = Math.round(Math.max(0, Math.min(255, F[i])));
  }
  return out;
}
