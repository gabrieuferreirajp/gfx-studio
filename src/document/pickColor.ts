import type { VectorObject } from './model.ts';
import type { Point } from '../geometry/pathGeometry.ts';
import { inverse, matrixOf, transformPoint } from '../geometry/objectTransforms.ts';
import { outlineDistance } from '../geometry/hitTest.ts';
import { allContents } from '../geometry/powerClip.ts';

/**
 * Conta-gotas: descobre a cor visível num ponto do desenho. Usado pela ferramenta Conta-gotas e pelo Alt do Pincel.
 * Diferente de olhar só o elemento sob o mouse, entra no conteúdo de PowerClip (que não recebe cliques) e passa
 * para o que está embaixo quando o pixel do bitmap é transparente.
 */
const imageCache = new Map<string, Promise<CanvasRenderingContext2D | null>>();
const toHex = (r: number, g: number, b: number) => '#' + [r, g, b].map(c => c.toString(16).padStart(2, '0')).join('');
const isColor = (c: string | undefined): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c);

/** Pixel do bitmap sob o ponto (null se fora do bitmap, transparente ou ilegível). */
export async function imagePixel(o: VectorObject, p: Point): Promise<string | null> {
  const src = o.src; if (!src) return null;
  if (!imageCache.has(src)) {
    if (imageCache.size > 8) imageCache.delete(imageCache.keys().next().value!);
    imageCache.set(src, new Promise(resolve => {
      const image = new Image();
      image.onload = () => { const canvas = window.document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; const context = canvas.getContext('2d', { willReadFrequently: true }); context?.drawImage(image, 0, 0); resolve(context); };
      image.onerror = () => resolve(null); image.src = src;
    }));
  }
  const context = await imageCache.get(src); if (!context) return null;
  let local: Point; try { local = transformPoint(inverse(matrixOf(o)), p); } catch { return null; }
  const u = Math.floor((local.x - o.x) / o.width * context.canvas.width), v = Math.floor((local.y - o.y) / o.height * context.canvas.height);
  if (u < 0 || v < 0 || u >= context.canvas.width || v >= context.canvas.height) return null;
  const [r, g, b, a] = context.getImageData(u, v, 1, 1).data;
  return a < 128 ? null : toHex(r, g, b);
}

/** Cor de um objeto exatamente neste ponto, ou null se o ponto não toca o objeto (ou ele não tem cor sólida). */
async function colorOfObject(o: VectorObject, p: Point): Promise<string | null> {
  if (o.hidden) return null;
  if (o.type === 'image') return imagePixel(o, p);
  if (o.type === 'text') { const l = transformPoint(inverse(matrixOf(o)), p); return l.x >= o.x && l.x <= o.x + o.width && l.y >= o.y && l.y <= o.y + o.height && isColor(o.fill) ? o.fill : null; }
  let hit: { distance: number; inside: boolean };
  try { hit = outlineDistance(o, p); } catch { return null; }
  const closed = o.type === 'rectangle' || o.type === 'ellipse' || !!o.commands?.some(c => c.type === 'Z');
  const stroked = !!o.stroke && o.stroke !== 'none' && (o.strokeWidth ?? 0) > 0;
  if (closed && hit.inside && o.fill !== 'none' && isColor(o.fill)) return o.fill;
  if (stroked && hit.distance <= (o.strokeWidth ?? 0) / 2 + 1 && isColor(o.stroke)) return o.stroke!;
  // Forma aberta ou sem preenchimento sólido: cor do preenchimento/contorno como no conta-gotas antigo, se o ponto está dentro.
  if (closed && hit.inside) return isColor(o.fill) ? o.fill : isColor(o.stroke) ? o.stroke! : null;
  return null;
}

/**
 * `ids`: objetos sob o ponteiro, do mais alto para o mais baixo (elementsFromPoint). Se for um quadro de PowerClip,
 * olha primeiro o conteúdo (do mais alto para o mais baixo) e só depois o próprio quadro.
 * Devolve null se não há cor (a página em branco é tratada por quem chama).
 */
export async function colorAtPoint(objects: VectorObject[], ids: string[], p: Point): Promise<string | null> {
  for (const id of ids) {
    const o = objects.find(x => x.id === id); if (!o) continue;
    const contents = allContents(objects, o.id);
    for (let i = contents.length - 1; i >= 0; i--) { const c = await colorOfObject(contents[i], p); if (c) return c; }
    const own = await colorOfObject(o, p);
    if (own) return own;
    // Conta-gotas antigo: cor do objeto mesmo que o ponto esteja só na área de clique (contorno fino, formas abertas).
    if (o.type !== 'image' && o.type !== 'text') { const c = isColor(o.fill) ? o.fill : isColor(o.stroke) ? o.stroke! : null; if (c && !contents.length) return c; }
  }
  return null;
}
