import type { VectorObject } from '../document/model.ts';
import { approximateMeasure, cssFont, fontPx, letterSpacingPx, lineLayout, type Measure } from './textLayout.ts';

/**
 * Caixa justa do texto artístico: do começo da primeira letra ao fim da última, e do topo da letra mais alta à base da mais
 * baixa (com o "g", "p", "y" descendo), como o CorelDRAW e o TraceDraw. A caixa de layout (linha inteira, com folga em cima e
 * embaixo) continua guardada no objeto; esta é a que vale para seleção, alinhamento, tamanho e posição.
 * No navegador usa a medição de verdade das letras; fora dele (testes) usa uma aproximação fixa.
 */
export interface Ink { x: number; y: number; width: number; height: number }
let cache = new WeakMap<VectorObject, Ink | null>();
// Fontes carregadas depois (embutidas em arquivos) mudam as medidas: recomeça.
if (typeof document !== 'undefined') document.fonts?.addEventListener?.('loadingdone', () => { cache = new WeakMap(); });
let context: CanvasRenderingContext2D | null | undefined;
const canvas = () => context !== undefined ? context : (context = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null);
/** Letras que descem da linha de base (usado só na aproximação, sem navegador). */
const DESCENDERS = /[gjpqyQ(),;[\]{}|]/;

function compute(o: VectorObject): Ink | null {
  const c = canvas(), measure: Measure = c ? (text, font) => { c.font = font; return c.measureText(text).width; } : approximateMeasure;
  const px = fontPx(o), spacing = letterSpacingPx(o, measure);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const box of lineLayout(o, measure)) {
    if (!box.line.trim()) continue;
    let left = 0, right = box.width, ascent = px * 0.72, descent = DESCENDERS.test(box.line) ? px * 0.21 : 0;
    if (c) {
      c.font = cssFont(o);
      if ('letterSpacing' in c) (c as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = spacing ? `${spacing}px` : '0px';
      const m = c.measureText(box.line);
      left = m.actualBoundingBoxLeft; right = m.actualBoundingBoxRight; ascent = m.actualBoundingBoxAscent; descent = m.actualBoundingBoxDescent;
      if ('letterSpacing' in c) (c as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
    }
    x0 = Math.min(x0, box.x - left); x1 = Math.max(x1, box.x + right);
    y0 = Math.min(y0, box.baseline - ascent); y1 = Math.max(y1, box.baseline + descent);
  }
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null;
  return { x: x0, y: y0, width: Math.max(0.5, x1 - x0), height: Math.max(0.5, y1 - y0) };
}
/** Caixa justa do texto (coordenadas locais, antes da matriz); `null` se não há letras visíveis (vale a caixa de layout). */
export function inkBox(o: VectorObject): Ink | null {
  const hit = cache.get(o);
  if (hit !== undefined) return hit;
  let box: Ink | null = null;
  try { box = compute(o); } catch { box = null; }
  cache.set(o, box);
  return box;
}
/** Só o texto artístico usa a caixa justa; o de parágrafo mostra o quadro e o de caminho tem a própria caixa. */
export const usesInkBox = (o: VectorObject) => o.type === 'text' && !o.paragraph && !o.textPath;
