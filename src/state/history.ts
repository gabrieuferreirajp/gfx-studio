import { documentReducer, previewReducer, type DocumentAction, type VectorDocument, type VectorObject } from '../document/model.ts';
import { refreshLinks } from '../geometry/links.ts';
import { goToPageId, pageList } from '../document/pages.ts';

export interface HistoryState {
  past: VectorDocument[];
  present: VectorDocument;
  future: VectorDocument[];
  transaction: VectorDocument | null;
  /** Versão salva: o documento salvo (comparado por conteúdo), uma impressão digital antiga (texto) ou null (nunca salvo). */
  saved: VectorDocument | string | null;
}
export type HistoryAction =
  | { type: 'edit'; action: DocumentAction }
  /** Ajuste automático do documento atual (efeitos ligados recalculados): não cria etapa no Desfazer. */
  | { type: 'amend'; action: DocumentAction }
  | { type: 'begin' | 'commit' | 'undo' | 'redo' }
  | { type: 'load'; document: VectorDocument }
  | { type: 'page'; id: string }
  | { type: 'restore'; state: HistoryState }
  | { type: 'saved'; snapshot: VectorDocument | string | null };
// Documentos são imutáveis: a impressão digital (JSON) é calculada uma única vez por versão.
const fingerprints = new WeakMap<VectorDocument, string>();
export function fingerprint(document: VectorDocument): string {
  let value = fingerprints.get(document);
  // A página ativa não faz parte do conteúdo: navegar entre páginas não marca alterações.
  if (value === undefined) { value = JSON.stringify(document.pages ? { ...document, objects: [], pages: pageList(document), page: undefined } : document); fingerprints.set(document, value); }
  return value;
}
// Comparação de conteúdo sem transformar o documento inteiro em texto a cada edição: objetos que não mudaram
// mantêm a mesma referência; só os diferentes são comparados campo a campo (e param na primeira diferença).
const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
function sameObject(a: VectorObject, b: VectorObject) {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof VectorObject>;
  for (const k of keys) if (!sameValue(a[k], b[k])) return false;
  return true;
}
function sameObjects(a: VectorObject[], b: VectorObject[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameObject(a[i], b[i])) return false;
  return true;
}
/** Mesmo conteúdo (o mesmo critério da impressão digital: a página ativa não conta). */
export function sameDocument(a: VectorDocument, b: VectorDocument): boolean {
  if (a === b) return true;
  if (!a.pages !== !b.pages) return false;
  const skip = a.pages ? ['objects', 'pages', 'page'] : ['objects'];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof VectorDocument>;
  for (const k of keys) if (!skip.includes(k) && !sameValue(a[k], b[k])) return false;
  if (!a.pages) return sameObjects(a.objects, b.objects);
  const pa = pageList(a), pb = pageList(b);
  return pa.length === pb.length && pa.every((p, i) => { const q = pb[i]; return p === q || (sameObjects(p.objects, q.objects) && sameValue({ ...p, objects: [] }, { ...q, objects: [] })); });
}
const same = sameDocument;
export function createHistory(document: VectorDocument): HistoryState {
  return { past: [], present: document, future: [], transaction: null, saved: document };
}
// "Alterado" é consultado em todo render: o resultado fica guardado por versão do documento.
const dirtyCache = new WeakMap<VectorDocument, { saved: HistoryState['saved']; dirty: boolean }>();
export function isDirty(state: HistoryState) {
  const { present, saved } = state;
  if (present === saved) return false;
  const cached = dirtyCache.get(present);
  if (cached && cached.saved === saved) return cached.dirty;
  const dirty = saved === null ? true : typeof saved === 'string' ? fingerprint(present) !== saved : !sameDocument(present, saved);
  dirtyCache.set(present, { saved, dirty });
  return dirty;
}
function commit(state: HistoryState): HistoryState {
  if (!state.transaction) return state;
  const changed = !same(state.transaction, state.present);
  return { ...state, transaction: null, past: changed ? [...state.past, state.transaction].slice(-100) : state.past, future: changed ? [] : state.future };
}
export function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  if (action.type === 'load') return createHistory(action.document);
  if (action.type === 'restore') return action.state;
  // Navegar entre páginas não entra no Desfazer: todas as versões passam a mostrar a mesma página.
  if (action.type === 'page') { const go = (d: VectorDocument) => goToPageId(d, action.id); return { ...state, present: go(state.present), past: state.past.map(go), future: state.future.map(go), transaction: state.transaction && go(state.transaction) }; }
  if (action.type === 'saved') return { ...commit(state), saved: action.snapshot };
  if (action.type === 'begin') return state.transaction ? state : { ...state, transaction: state.present };
  if (action.type === 'commit') return commit(state);
  if (action.type === 'amend') { const present = previewReducer(state.present, action.action); return same(present, state.present) ? state : { ...state, present }; }
  if (action.type === 'edit') {
    // Conectores e cotas ligados acompanham os objetos alterados por esta ação.
    const present = refreshLinks(documentReducer(state.present, action.action));
    if (same(present, state.present)) return state;
    return { ...state, present, past: state.transaction ? state.past : [...state.past, state.present].slice(-100), future: state.transaction ? state.future : [] };
  }
  const settled = commit(state);
  if (action.type === 'undo') {
    const previous = settled.past.at(-1);
    return previous ? { ...settled, present: previous, past: settled.past.slice(0, -1), future: [settled.present, ...settled.future] } : settled;
  }
  const next = settled.future[0];
  return next ? { ...settled, present: next, past: [...settled.past, settled.present].slice(-100), future: settled.future.slice(1) } : settled;
}
