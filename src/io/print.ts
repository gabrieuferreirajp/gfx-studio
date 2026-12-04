import type { VectorDocument } from '../document/model.ts';
import { exportScene, toSvg } from './exporters.ts';
import { pageList, pageSize } from '../document/pages.ts';
import { browserMeasure } from '../text/textMeasure.ts';
import { desktop } from './desktop.ts';

const escapeHtml = (text: string) => text.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
/** HTML de impressão: uma folha por página do documento, no tamanho real da página (mm), sem margens. */
export function printHtml(document: VectorDocument): string {
  // Páginas de tamanhos diferentes: uma regra @page com nome para cada tamanho (CSS `page`).
  const sizes: string[] = [], mm = (px: number) => (px * 25.4 / 96).toFixed(3);
  const pages = pageList(document).map((page, i) => {
    const size = pageSize(document, i), key = `${mm(size.width)}mm ${mm(size.height)}mm`;
    if (!sizes.includes(key)) sizes.push(key);
    const svg = toSvg(exportScene({ ...document, artboard: size, objects: page.objects, pages: undefined, page: undefined }, 'page', []), browserMeasure, '#ffffff').replace(/^<\?xml[^>]*>\s*/, '');
    return `<div class="page" style="page:s${sizes.indexOf(key)};width:${mm(size.width)}mm;height:${mm(size.height)}mm">${svg}</div>`;
  });
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(document.name)}</title><style>@page{size:${sizes[0]};margin:0}${sizes.map((key, i) => `@page s${i}{size:${key};margin:0}`).join('')}html,body{margin:0;padding:0;background:#fff}.page{overflow:hidden;break-after:page}.page:last-child{break-after:auto}.page>svg{display:block;width:100%;height:100%}</style></head><body>${pages.join('')}</body></html>`;
}
/**
 * Arquivo › Imprimir (Ctrl+P): abre a janela de impressão do Windows com todas as páginas.
 * No aplicativo instalado a impressão roda numa janela oculta própria; no navegador, num iframe.
 */
export async function printDocument(document: VectorDocument): Promise<string> {
  const html = printHtml(document), count = pageList(document).length;
  if (desktop?.print) {
    const result = await desktop.print(html);
    if (!result.ok) throw new Error(result.error || 'Não foi possível imprimir.');
    return result.canceled ? 'Impressão cancelada.' : `Enviado para impressão: ${count} página(s).`;
  }
  const frame = window.document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = html;
  window.document.body.appendChild(frame);
  await new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
  await Promise.all([...frame.contentDocument!.images].map(image => image.decode().catch(() => undefined)));
  frame.contentWindow!.focus(); frame.contentWindow!.print();
  window.setTimeout(() => frame.remove(), 60000);
  return `Janela de impressão aberta: ${count} página(s).`;
}
