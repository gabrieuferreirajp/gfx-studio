import type { Pixels } from './bitmapEffects.ts';

/**
 * Filtros de Ruído do Photoshop (Filtro › Ruído) sobre pixels RGBA; a transparência é mantida.
 *  - Adicionar ruído: Quantidade (%), Distribuição (uniforme/gaussiana) e Monocromático.
 *  - Reduzir ruído: Intensidade, Preservar detalhes, Reduzir ruído da cor e Detalhes de nitidez.
 *  - Mediana: Raio. Poeira e riscos: Raio e Limiar. Remover manchas: automático (preserva as arestas).
 * `scale` (≤ 1) é a redução da pré-visualização: raios em pixels ficam na mesma proporção da imagem real.
 */
export type NoiseKind = 'add' | 'reduce' | 'median' | 'dust' | 'despeckle';
export interface NoiseParams {
  amount?: number; distribution?: 'uniform' | 'gaussian'; monochrome?: boolean; seed?: number;
  strength?: number; preserve?: number; colorNoise?: number; sharpen?: number;
  radius?: number; threshold?: number;
}
export const noiseOrder: NoiseKind[] = ['add', 'reduce', 'median', 'dust', 'despeckle'];
export const noiseLabels: Record<NoiseKind, string> = { add: 'Adicionar ruído', reduce: 'Reduzir ruído', median: 'Mediana', dust: 'Poeira e riscos', despeckle: 'Remover manchas' };
/** Aplicados direto, sem janela (como o Remover manchas do Photoshop). */
export const instantNoises: NoiseKind[] = ['despeckle'];
export const noiseDefaults: Record<NoiseKind, NoiseParams> = {
  add: { amount: 12.5, distribution: 'uniform', monochrome: false },
  reduce: { strength: 6, preserve: 60, colorNoise: 45, sharpen: 25 },
  median: { radius: 3 },
  dust: { radius: 1, threshold: 0 },
  despeckle: {},
};
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Gerador de números aleatórios com semente (mesma semente = mesmo ruído, para a pré-visualização não tremer). */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function addNoise(src: Pixels, p: NoiseParams): Pixels {
  const { data, width, height } = src, out = new Uint8ClampedArray(data), rand = seeded(p.seed ?? 12345);
  const amount = clamp(p.amount ?? 12.5, 0, 400), uniform = (p.distribution ?? 'uniform') === 'uniform', range = amount * 1.275, sigma = amount * 0.9;
  const one = () => uniform ? (rand() * 2 - 1) * range : Math.sqrt(-2 * Math.log(Math.max(1e-12, rand()))) * Math.cos(2 * Math.PI * rand()) * sigma;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    if (p.monochrome) { const n = one(); out[i] = data[i] + n; out[i + 1] = data[i + 1] + n; out[i + 2] = data[i + 2] + n; }
    else { out[i] = data[i] + one(); out[i + 1] = data[i + 1] + one(); out[i + 2] = data[i + 2] + one(); }
  }
  return { width, height, data: out };
}

/** Desfoque de caixa separável de um canal (bordas repetidas). */
function boxBlur(channel: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return channel;
  const tmp = new Float32Array(channel.length), out = new Float32Array(channel.length), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w; let sum = 0;
    for (let i = -r; i <= r; i++) sum += channel[row + clamp(i, 0, w - 1)];
    for (let x = 0; x < w; x++) { tmp[row + x] = sum / n; sum += channel[row + clamp(x + r + 1, 0, w - 1)] - channel[row + clamp(x - r, 0, w - 1)]; }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += tmp[clamp(i, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = sum / n; sum += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x]; }
  }
  return out;
}

function reduceNoise(src: Pixels, p: NoiseParams, scale: number): Pixels {
  const { width: w, height: h, data } = src;
  const strength = clamp(p.strength ?? 6, 0, 10), preserve = clamp(p.preserve ?? 60, 0, 100) / 100, colorNoise = clamp(p.colorNoise ?? 45, 0, 100) / 100, sharpen = clamp(p.sharpen ?? 25, 0, 100) / 100;
  const n = w * h;
  let r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { r[i] = data[i * 4]; g[i] = data[i * 4 + 1]; b[i] = data[i * 4 + 2]; }
  // 1) Ruído de luminosidade: filtro bilateral (suaviza as áreas, preserva as arestas conforme "Preservar detalhes").
  if (strength > 0) {
    const R = clamp(Math.round((1 + strength / 3) * Math.max(0.5, scale)), 1, 4), sigmaS = R / 1.5 + 0.3, sigmaR = (8 + strength * 9) * (1 - 0.8 * preserve) + 1;
    const spatial: number[] = [];
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) spatial.push(Math.exp(-(dx * dx + dy * dy) / (2 * sigmaS * sigmaS)));
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
    const nr = new Float32Array(n), ng = new Float32Array(n), nb = new Float32Array(n), inv = 1 / (2 * sigmaR * sigmaR);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; let k = 0, sr = 0, sg = 0, sb = 0, sw = 0;
      for (let dy = -R; dy <= R; dy++) {
        const yy = clamp(y + dy, 0, h - 1) * w;
        for (let dx = -R; dx <= R; dx++, k++) {
          const j = yy + clamp(x + dx, 0, w - 1), a = data[j * 4 + 3]; if (a === 0) continue;
          const d = lum[j] - lum[i], wt = spatial[k] * Math.exp(-d * d * inv) * (a / 255);
          sr += r[j] * wt; sg += g[j] * wt; sb += b[j] * wt; sw += wt;
        }
      }
      if (sw > 0) { nr[i] = sr / sw; ng[i] = sg / sw; nb[i] = sb / sw; } else { nr[i] = r[i]; ng[i] = g[i]; nb[i] = b[i]; }
    }
    r = nr; g = ng; b = nb;
  }
  // 2) Ruído de cor: suaviza só o que é cor (Cb/Cr), mantendo a luminosidade.
  if (colorNoise > 0) {
    const rc = Math.max(1, Math.round(colorNoise * 4 * Math.max(0.3, scale))), Y = new Float32Array(n), Cb = new Float32Array(n), Cr = new Float32Array(n);
    for (let i = 0; i < n; i++) { Y[i] = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i]; Cb[i] = b[i] - Y[i]; Cr[i] = r[i] - Y[i]; }
    const sb2 = boxBlur(boxBlur(Cb, w, h, rc), w, h, rc), sr2 = boxBlur(boxBlur(Cr, w, h, rc), w, h, rc);
    for (let i = 0; i < n; i++) {
      const cb = Cb[i] + (sb2[i] - Cb[i]) * colorNoise, cr = Cr[i] + (sr2[i] - Cr[i]) * colorNoise;
      r[i] = Y[i] + cr; b[i] = Y[i] + cb; g[i] = (Y[i] - 0.299 * r[i] - 0.114 * b[i]) / 0.587;
    }
  }
  // 3) Detalhes de nitidez: realce leve para recuperar a definição perdida.
  if (sharpen > 0) {
    const sr3 = boxBlur(r, w, h, 1), sg3 = boxBlur(g, w, h, 1), sb3 = boxBlur(b, w, h, 1), k = sharpen * 1.5;
    for (let i = 0; i < n; i++) { r[i] += (r[i] - sr3[i]) * k; g[i] += (g[i] - sg3[i]) * k; b[i] += (b[i] - sb3[i]) * k; }
  }
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < n; i++) { out[i * 4] = r[i]; out[i * 4 + 1] = g[i]; out[i * 4 + 2] = b[i]; out[i * 4 + 3] = data[i * 4 + 3]; }
  return { width: w, height: h, data: out };
}

/** Mediana por canal (histograma deslizante de Huang: custo proporcional ao raio, não à área). Só RGB. */
export function medianFilter(src: Pixels, radius: number): Uint8ClampedArray {
  const { width: w, height: h, data } = src, r = Math.max(1, Math.round(radius)), out = new Uint8ClampedArray(data), half = Math.floor(((2 * r + 1) * (2 * r + 1)) / 2);
  const hist = new Int32Array(256);
  for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) {
    hist.fill(0);
    const rows: number[] = []; for (let dy = -r; dy <= r; dy++) rows.push(clamp(y + dy, 0, h - 1) * w);
    for (let dx = -r; dx <= r; dx++) { const x = clamp(dx, 0, w - 1); for (const row of rows) hist[data[(row + x) * 4 + c]]++; }
    let m = 0, lt = 0;
    for (let x = 0; x < w; x++) {
      if (x > 0) {
        const xo = clamp(x - r - 1, 0, w - 1), xi = clamp(x + r, 0, w - 1);
        for (const row of rows) {
          const vo = data[(row + xo) * 4 + c]; hist[vo]--; if (vo < m) lt--;
          const vi = data[(row + xi) * 4 + c]; hist[vi]++; if (vi < m) lt++;
        }
      }
      while (lt > half) { m--; lt -= hist[m]; }
      while (lt + hist[m] <= half) { lt += hist[m]; m++; }
      out[(y * w + x) * 4 + c] = m;
    }
  }
  return out;
}

function dustAndScratches(src: Pixels, p: NoiseParams, scale: number): Pixels {
  const radius = Math.max(1, Math.round(clamp(p.radius ?? 1, 1, 200) * Math.max(0.05, scale))), threshold = clamp(p.threshold ?? 0, 0, 255), med = medianFilter(src, radius), out = new Uint8ClampedArray(src.data);
  for (let i = 0; i < out.length; i += 4) {
    if (src.data[i + 3] === 0) continue;
    const diff = Math.max(Math.abs(src.data[i] - med[i]), Math.abs(src.data[i + 1] - med[i + 1]), Math.abs(src.data[i + 2] - med[i + 2]));
    if (threshold === 0 || diff >= threshold) { out[i] = med[i]; out[i + 1] = med[i + 1]; out[i + 2] = med[i + 2]; }
  }
  return { width: src.width, height: src.height, data: out };
}

/** Remover manchas: suaviza tudo, menos as arestas (achadas por gradiente de luminosidade). */
function despeckle(src: Pixels): Pixels {
  const { width: w, height: h, data } = src, lum = new Float32Array(w * h), edge = new Uint8Array(w * h), out = new Uint8ClampedArray(data);
  for (let i = 0; i < w * h; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const L = (x: number, y: number) => lum[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = L(x + 1, y - 1) + 2 * L(x + 1, y) + L(x + 1, y + 1) - L(x - 1, y - 1) - 2 * L(x - 1, y) - L(x - 1, y + 1);
    const gy = L(x - 1, y + 1) + 2 * L(x, y + 1) + L(x + 1, y + 1) - L(x - 1, y - 1) - 2 * L(x, y - 1) - L(x + 1, y - 1);
    edge[y * w + x] = (Math.abs(gx) + Math.abs(gy)) / 4 > 12 ? 1 : 0;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (edge[i] || data[i * 4 + 3] === 0) continue;
    let sr = 0, sg = 0, sb = 0, k = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const j = clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1); if (edge[j] || data[j * 4 + 3] === 0) continue;
      sr += data[j * 4]; sg += data[j * 4 + 1]; sb += data[j * 4 + 2]; k++;
    }
    if (k) { out[i * 4] = sr / k; out[i * 4 + 1] = sg / k; out[i * 4 + 2] = sb / k; }
  }
  return { width: w, height: h, data: out };
}

/** Aplica o filtro e devolve pixels novos (a entrada não é alterada). */
export function applyNoise(src: Pixels, kind: NoiseKind, params: NoiseParams = {}, scale = 1): Pixels {
  const p = { ...noiseDefaults[kind], ...params };
  if (kind === 'add') return addNoise(src, p);
  if (kind === 'reduce') return reduceNoise(src, p, scale);
  if (kind === 'median') return { width: src.width, height: src.height, data: (() => { const m = medianFilter(src, Math.max(1, Math.round(clamp(p.radius ?? 3, 1, 200) * Math.max(0.05, scale)))); for (let i = 3; i < m.length; i += 4) m[i] = src.data[i]; return m; })() };
  if (kind === 'dust') return dustAndScratches(src, p, scale);
  return despeckle(src);
}
