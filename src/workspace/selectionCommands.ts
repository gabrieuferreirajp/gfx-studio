import type { VectorDocument } from '../document/model';
import { invertSelection, selectSimilar, similarLabels, similarProblem, type SimilarKind } from '../document/selectionTools';

/** O mínimo do editor que os comandos de seleção usam (o menu e o teclado passam o mesmo). */
export interface SelectionEditor { document: VectorDocument; selectedIds: string[]; setSelection: (ids: string[]) => void; setMessage: (text: string) => void }
const plural = (n: number) => `${n} objeto${n === 1 ? '' : 's'}`;
/** Editar › Selecionar iguais › … */
export function runSimilar(editor: SelectionEditor, kind: SimilarKind) {
  const problem = similarProblem(editor.document, editor.selectedIds, kind);
  if (problem) { editor.setMessage(problem); return; }
  const ids = selectSimilar(editor.document, editor.selectedIds, kind);
  editor.setSelection(ids);
  editor.setMessage(`${plural(ids.length)} com o mesmo ${similarLabels[kind].toLowerCase()} selecionado${ids.length === 1 ? '' : 's'}.`);
}
/** Editar › Inverter seleção. */
export function runInvert(editor: SelectionEditor) {
  const ids = invertSelection(editor.document, editor.selectedIds);
  editor.setSelection(ids);
  editor.setMessage(ids.length ? `Seleção invertida: ${plural(ids.length)}.` : 'Nada para selecionar: todos os objetos já estavam selecionados.');
}
