import type { FillGradient, GradientStop } from './model.ts';
import { colorAt, sortStops } from './paint.ts';

/**
 * Degradê no estilo do Photoshop: pontos de COR (embaixo da barra) e pontos de OPACIDADE (em cima) são separados.
 * No documento eles viram uma lista só de `GradientStop` (cor + opacidade em cada posição).
 */
export interface ColorStop { offset: number; color: string }
export interface AlphaStop { offset: number; opacity: number }
export interface GradientRecipe { colors: ColorStop[]; alphas: AlphaStop[] }
export type GradientStyle = 'linear' | 'radial' | 'reflected';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const round = (v: number) => Math.round(v * 10000) / 10000;
/** Opacidade numa posição 0–1, entre os pontos de opacidade. */
export function alphaAt(alphas: AlphaStop[], t: number): number {
  const s = [...alphas].sort((a, b) => a.offset - b.offset);
  if (!s.length) return 1;
  if (t <= s[0].offset) return s[0].opacity;
  for (let i = 1; i < s.length; i++) if (t <= s[i].offset) {
    const a = s[i - 1], b = s[i], k = b.offset - a.offset < 1e-9 ? 1 : (t - a.offset) / (b.offset - a.offset);
    return a.opacity + (b.opacity - a.opacity) * k;
  }
  return s.at(-1)!.opacity;
}
/** Junta cores e opacidades numa lista de pontos (todas as posições usadas por uma ou outra). */
export function mergeStops(recipe: GradientRecipe, opacity = 1): GradientStop[] {
  const colors = recipe.colors.length ? recipe.colors : [{ offset: 0, color: '#000000' }];
  const offsets = [...new Set([...colors, ...recipe.alphas].map(s => round(clamp01(s.offset))))].sort((a, b) => a - b);
  return offsets.map(offset => {
    const o = alphaAt(recipe.alphas, offset) * opacity, stop: GradientStop = { offset, color: colorAt(colors.map(c => ({ ...c })), offset).color };
    if (o < 0.9995) stop.opacity = Math.round(o * 1000) / 1000;
    return stop;
  });
}
/** Separa os pontos do documento em cores e opacidades (para editar). Opacidade toda igual vira só 2 pontos. */
export function splitStops(stops: GradientStop[]): GradientRecipe {
  const s = sortStops(stops);
  const colors = s.map(x => ({ offset: x.offset, color: x.color }));
  const alphas = s.map(x => ({ offset: x.offset, opacity: x.opacity ?? 1 }));
  const same = alphas.every(a => Math.abs(a.opacity - alphas[0].opacity) < 1e-6);
  return { colors, alphas: same ? [{ offset: 0, opacity: alphas[0]?.opacity ?? 1 }, { offset: 1, opacity: alphas[0]?.opacity ?? 1 }] : alphas };
}
export const reverseRecipe = (r: GradientRecipe): GradientRecipe => ({
  colors: r.colors.map(c => ({ ...c, offset: round(1 - c.offset) })).sort((a, b) => a.offset - b.offset),
  alphas: r.alphas.map(a => ({ ...a, offset: round(1 - a.offset) })).sort((a, b) => a.offset - b.offset),
});
/** Refletido (Photoshop): o degradê sai do ponto inicial para os dois lados. Vira um linear espelhado. */
export function reflectStops(stops: GradientStop[]): GradientStop[] {
  const s = sortStops(stops);
  return sortStops([...s.map(x => ({ ...x, offset: round(0.5 - x.offset / 2) })), ...s.map(x => ({ ...x, offset: round(0.5 + x.offset / 2) }))])
    .filter((x, i, all) => i === 0 || Math.abs(x.offset - all[i - 1].offset) > 1e-6 || x.color !== all[i - 1].color || (x.opacity ?? 1) !== (all[i - 1].opacity ?? 1));
}
/**
 * Degradê do arraste: início e fim em frações da caixa do objeto. Linear e radial como no Photoshop;
 * refletido começa no ponto espelhado para o centro ficar no ponto inicial.
 */
export function dragGradient(recipe: GradientRecipe, style: GradientStyle, reverse: boolean, opacity: number, start: { x: number; y: number }, end: { x: number; y: number }): FillGradient {
  const stops = mergeStops(reverse ? reverseRecipe(recipe) : recipe, opacity);
  if (style === 'radial') return { type: 'radial', x1: start.x, y1: start.y, x2: end.x, y2: end.y, stops };
  if (style === 'reflected') return { type: 'linear', x1: 2 * start.x - end.x, y1: 2 * start.y - end.y, x2: end.x, y2: end.y, stops: reflectStops(stops) };
  return { type: 'linear', x1: start.x, y1: start.y, x2: end.x, y2: end.y, stops };
}
/** Ângulo preso em múltiplos de 45° (Shift no Photoshop). */
export function snap45(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy), a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
}
const two = (a: string, b: string): GradientRecipe => ({ colors: [{ offset: 0, color: a }, { offset: 1, color: b }], alphas: [{ offset: 0, opacity: 1 }, { offset: 1, opacity: 1 }] });
const many = (...colors: string[]): GradientRecipe => ({ colors: colors.map((color, i) => ({ offset: round(i / (colors.length - 1)), color })), alphas: [{ offset: 0, opacity: 1 }, { offset: 1, opacity: 1 }] });
export interface GradientPreset { name: string; recipe: GradientRecipe | ((fg: string, bg: string) => GradientRecipe) }
/** Predefinições (as "Básicas" do Photoshop usam as cores de frente e de fundo, aqui as cores do pincel). */
export const gradientPresets: GradientPreset[] = [
  { name: 'Frente para fundo (cores do pincel)', recipe: (fg, bg) => two(fg, bg) },
  { name: 'Frente para transparente', recipe: fg => ({ colors: [{ offset: 0, color: fg }, { offset: 1, color: fg }], alphas: [{ offset: 0, opacity: 1 }, { offset: 1, opacity: 0 }] }) },
  { name: 'Preto para branco', recipe: two('#000000', '#ffffff') },
  { name: 'Branco para transparente', recipe: { colors: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#ffffff' }], alphas: [{ offset: 0, opacity: 1 }, { offset: 1, opacity: 0 }] } },
  { name: 'Arco-íris', recipe: many('#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000') },
  { name: 'Pôr do sol', recipe: many('#2b1055', '#d53369', '#f5a623', '#ffe29f') },
  { name: 'Oceano', recipe: many('#001f54', '#0466c8', '#48cae4', '#caf0f8') },
  { name: 'Floresta', recipe: many('#0b3d20', '#2d6a4f', '#95d5b2') },
  { name: 'Cobre', recipe: many('#3d1c02', '#b87333', '#f4c7a1', '#8a4b1d') },
  { name: 'Prata', recipe: many('#6e6e6e', '#f2f2f2', '#9a9a9a', '#e6e6e6', '#5a5a5a') },
  { name: 'Dourado', recipe: many('#7a5200', '#f5d76e', '#b8860b', '#fff3b0', '#8a6100') },
  { name: 'Fogo', recipe: many('#3a0000', '#c1121f', '#f77f00', '#fcbf49') },
];
export const presetRecipe = (p: GradientPreset, fg: string, bg: string) => typeof p.recipe === 'function' ? p.recipe(fg, bg) : p.recipe;
/** CSS do degradê (amostras e barra), com a opacidade de cada ponto. */
export function recipeCss(recipe: GradientRecipe, angle = 90) {
  const rgba = (s: GradientStop) => { const h = s.color, o = s.opacity ?? 1; return `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${o})`; };
  return `linear-gradient(${angle}deg,${mergeStops(recipe).map(s => `${rgba(s)} ${s.offset * 100}%`).join(',')})`;
}
