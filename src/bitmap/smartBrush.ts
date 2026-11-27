import { dist } from './removeBackground.ts';

/**
 * Pincel inteligente (Manter / Apagar): a pincelada só vale onde a foto tem cor parecida com a que está sob o centro
 * do pincel. Dá para passar "por cima" da borda sem cuidado: o que não parece com o ponto de partida fica de fora.
 */
export const SMART_MAX_REFS = 12;

/** Cor média (RGB) ao redor de (cx, cy), ignorando pixels transparentes. Devolve null se não houver cor. */
export function sampleColor(data: Uint8ClampedArray, width: number, height: number, cx: number, cy: number, radius: number): number[] | null {
  const r = Math.max(1, Math.round(radius)), x0 = Math.max(0, Math.round(cx) - r), x1 = Math.min(width - 1, Math.round(cx) + r);
  const y0 = Math.max(0, Math.round(cy) - r), y1 = Math.min(height - 1, Math.round(cy) + r);
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = (y * width + x) * 4; if (data[i + 3] < 16) continue;
    sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; n++;
  }
  return n ? [sr / n, sg / n, sb / n] : null;
}
/** Junta a cor às referências: se já existe uma parecida, faz a média; senão guarda uma nova (no máximo 12). */
export function addReference(refs: number[][], color: number[], tolerance: number) {
  for (const ref of refs) if (dist(color[0], color[1], color[2], ref) < tolerance * 0.5) { for (let k = 0; k < 3; k++) ref[k] = ref[k] * 0.9 + color[k] * 0.1; return; }
  if (refs.length < SMART_MAX_REFS) refs.push([...color]);
}
/** 1 se a cor é parecida com alguma referência, caindo a 0 até 1,5× a tolerância. */
export function affinity(r: number, g: number, b: number, refs: number[][], tolerance: number): number {
  let m = Infinity; for (const ref of refs) m = Math.min(m, dist(r, g, b, ref));
  if (m <= tolerance) return 1;
  return m >= tolerance * 1.5 ? 0 : 1 - (m - tolerance) / (tolerance * 0.5);
}
/**
 * Multiplica a opacidade da pincelada pela semelhança de cor com a foto. `stroke` é o recorte RGBA da pincelada
 * (começando em x0, y0 da máscara); `colors` é a foto inteira na resolução da máscara (RGBA, largura `width`).
 * Pixels onde a foto é transparente não são alterados.
 */
export function applyAffinity(stroke: Uint8ClampedArray, strokeWidth: number, strokeHeight: number, x0: number, y0: number, colors: Uint8ClampedArray, width: number, refs: number[][], tolerance: number) {
  if (!refs.length) return;
  for (let y = 0; y < strokeHeight; y++) for (let x = 0; x < strokeWidth; x++) {
    const i = (y * strokeWidth + x) * 4, a = stroke[i + 3]; if (!a) continue;
    const j = ((y0 + y) * width + x0 + x) * 4; if (colors[j + 3] < 16) continue;
    stroke[i + 3] = Math.round(a * affinity(colors[j], colors[j + 1], colors[j + 2], refs, tolerance));
  }
}
