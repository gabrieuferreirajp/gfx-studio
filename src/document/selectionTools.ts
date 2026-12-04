import type { VectorDocument, VectorObject } from './model.ts';
import { isBlocked } from './layers.ts';

/**
 * Selecionar iguais (Editar › Selecionar iguais) e Inverter seleção, como no CorelDRAW e no TraceDraw.
 * Só entram objetos que dá para clicar: visíveis, destravados e fora do conteúdo de PowerClip.
 */
export type SimilarKind = 'fill' | 'outline' | 'type' | 'font';
export const similarLabels: Record<SimilarKind, string> = { fill: 'Preenchimento', outline: 'Contorno', type: 'Tipo de objeto', font: 'Texto (fonte e tamanho)' };
const pickable = (doc: VectorDocument, o: VectorObject) => !isBlocked(doc, o) && !o.clipParent;
/** Chave de comparação do objeto para cada critério (`null`: o objeto não tem esse critério). */
function keyOf(o: VectorObject, kind: SimilarKind): string | null {
  if (kind === 'fill') return o.type === 'image' ? null : `${String(o.fill ?? 'none').toLowerCase()}|${o.fillSpot ?? ''}`;
  if (kind === 'outline') return o.type === 'image' ? null : `${String(o.stroke ?? 'none').toLowerCase()}|${o.strokeSpot ?? ''}`;
  if (kind === 'type') return o.type;
  return o.type === 'text' ? `${String(o.fontFamily ?? '').toLowerCase()}|${o.fontSize ?? ''}|${o.fontWeight ?? (o.bold ? 700 : 400)}|${o.italic ? 1 : 0}` : null;
}
/** Todos os objetos iguais aos selecionados pelo critério (os próprios selecionados também ficam). */
export function selectSimilar(doc: VectorDocument, selectedIds: string[], kind: SimilarKind): string[] {
  const keys = new Set(doc.objects.filter(o => selectedIds.includes(o.id)).map(o => keyOf(o, kind)).filter((k): k is string => k !== null));
  if (!keys.size) return [];
  return doc.objects.filter(o => pickable(doc, o) && keys.has(keyOf(o, kind) ?? '\u0000')).map(o => o.id);
}
/** Mensagem do que faltou, para o aviso na tela. */
export function similarProblem(doc: VectorDocument, selectedIds: string[], kind: SimilarKind): string | null {
  if (!selectedIds.length) return 'Selecione um objeto para achar os iguais a ele.';
  if (kind === 'font' && !doc.objects.some(o => selectedIds.includes(o.id) && o.type === 'text')) return 'Selecione um texto para achar os de mesma fonte e tamanho.';
  if (!doc.objects.some(o => selectedIds.includes(o.id) && keyOf(o, kind) !== null)) return 'O objeto selecionado não tem esse critério (bitmaps não têm preenchimento nem contorno).';
  return null;
}
/** Seleciona o que não estava selecionado (e solta o que estava). */
export function invertSelection(doc: VectorDocument, selectedIds: string[]): string[] {
  const chosen = new Set(selectedIds);
  return doc.objects.filter(o => pickable(doc, o) && !chosen.has(o.id)).map(o => o.id);
}
/** Grupos de seleção 0 a 9 (Ctrl+número guarda, o número seleciona de novo): ficam na memória da sessão, por documento. */
const groups = new Map<string, string[]>();
export const storeSelectionGroup = (docId: string, n: number, ids: string[]) => { groups.set(`${docId}:${n}`, [...ids]); };
/** Os objetos do grupo que ainda existem e podem ser clicados. */
export function recallSelectionGroup(doc: VectorDocument, n: number): string[] {
  const ids = groups.get(`${doc.id}:${n}`) ?? [], live = new Set(doc.objects.filter(o => pickable(doc, o)).map(o => o.id));
  return ids.filter(id => live.has(id));
}
export const hasSelectionGroup = (docId: string, n: number) => groups.has(`${docId}:${n}`);
