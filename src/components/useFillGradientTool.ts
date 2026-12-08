import { useRef } from 'react';
import { useEditor } from '../state/EditorContext';
import type { Point } from '../geometry/pathGeometry';
import type { VectorObject } from '../document/model';
import { gradientFraction, gradientPoints } from '../document/transparency';
import { gradientFill } from '../document/paint';
import { dragGradient, snap45, type GradientRecipe, type GradientStyle } from '../document/gradientStops';

/** Opções da ferramenta Degradê (barra de propriedades), guardadas entre as sessões. */
export interface GradientToolOptions { recipe: GradientRecipe; style: GradientStyle; reverse: boolean; opacity: number }
const KEY = 'vectorstudio.gradientTool';
const initial: GradientToolOptions = { recipe: { colors: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }], alphas: [{ offset: 0, opacity: 1 }, { offset: 1, opacity: 1 }] }, style: 'linear', reverse: false, opacity: 100 };
function load(): GradientToolOptions {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (v && Array.isArray(v.recipe?.colors) && v.recipe.colors.length && Array.isArray(v.recipe?.alphas) && ['linear', 'radial', 'reflected'].includes(v.style)) return { ...initial, ...v, opacity: Math.max(1, Math.min(100, Number(v.opacity) || 100)) }; } catch { /* sem preferências */ }
  return initial;
}
let options = load();
const listeners = new Set<() => void>();
export const gradientToolStore = {
  get: () => options,
  set: (patch: Partial<GradientToolOptions>) => { options = { ...options, ...patch }; try { localStorage.setItem(KEY, JSON.stringify(options)); } catch { /* preferências indisponíveis */ } listeners.forEach(l => l()); },
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};
/** Início e fim do último arraste de cada objeto (frações da caixa), para refazer o degradê ao mudar as opções. */
const lines = new Map<string, { start: Point; end: Point }>();
/** Linha do degradê do objeto: a do último arraste; senão, a guardada no próprio degradê. */
export function gradientLine(o: VectorObject) {
  const known = lines.get(o.id), g = o.fillGradient;
  if (known) return known;
  return g ? { start: { x: g.x1, y: g.y1 }, end: { x: g.x2, y: g.y2 } } : null;
}
const paintable = (o: VectorObject | undefined): o is VectorObject => !!o && o.type !== 'image' && !o.locked;
/** Refaz o degradê dos objetos com as opções atuais (mudanças na barra e no Editor de degradê valem na hora). */
export function regradient(objects: VectorObject[], ids: string[], o = gradientToolStore.get()): VectorObject[] {
  const set = new Set(ids);
  return objects.map(x => { if (!set.has(x.id) || !x.fillGradient || !paintable(x)) return x; const l = gradientLine(x)!; return gradientFill(x, dragGradient(o.recipe, o.style, o.reverse, o.opacity / 100, l.start, l.end)); });
}

type Drag = { pointerId: number; kind: 'start' | 'end' | 'create'; ids: string[]; from: Point; started: boolean };
/**
 * Ferramenta Degradê (G), como no Photoshop: arraste sobre o objeto do ponto onde o degradê começa até onde termina
 * (Shift: ângulo de 45 em 45°). Vale para todos os objetos selecionados. Depois, as alças ajustam início e fim.
 */
export function useFillGradientTool() {
  const { document, selectedIds, tool, chooseObject, select, dispatch, beginEdit, commitEdit, viewport, setMessage } = useEditor();
  const drag = useRef<Drag | null>(null);
  const active = tool === 'gradient';
  const byId = active ? new Map(document.objects.map(o => [o.id, o])) : null;
  const chosen = new Set(selectedIds);
  const roots = byId ? selectedIds.filter(id => { const o = byId.get(id); return paintable(o) && (!o.clipParent || !chosen.has(o.clipParent)); }) : [];
  const target = roots.length === 1 ? byId!.get(roots[0]) : undefined;
  function apply(ids: string[], line: (o: VectorObject) => { start: Point; end: Point }) {
    const set = new Set(ids), o = gradientToolStore.get();
    dispatch({ type: 'set-objects', objects: document.objects.map(x => { if (!set.has(x.id) || !paintable(x)) return x; const l = line(x); lines.set(x.id, l); return gradientFill(x, dragGradient(o.recipe, o.style, o.reverse, o.opacity / 100, l.start, l.end)); }) });
  }
  function down(element: Element, p: Point, pointerId: number, id: string | null, shift: boolean) {
    const handle = element.closest('[data-fill-gradient-handle]')?.getAttribute('data-fill-gradient-handle') as 'start' | 'end' | undefined;
    if (handle && target?.fillGradient) { beginEdit(); drag.current = { pointerId, kind: handle, ids: [target.id], from: p, started: true }; return true; }
    // Photoshop: o degradê vale para a seleção; clicar num objeto fora dela escolhe esse objeto.
    let ids = roots;
    if (id && !selectedIds.includes(id)) ids = chooseObject(id, shift).filter(i => paintable(document.objects.find(o => o.id === i)));
    if (!ids.length) { if (!id) select(null); setMessage('Degradê: selecione um objeto (ou arraste começando em cima dele).'); return false; }
    beginEdit(); drag.current = { pointerId, kind: 'create', ids, from: p, started: false };
    return true;
  }
  function move(p: Point, pointerId: number, shift = false) {
    const d = drag.current;
    if (!d || d.pointerId !== pointerId) return;
    if (!d.started) { if (Math.hypot(p.x - d.from.x, p.y - d.from.y) * viewport.zoom < 4) return; d.started = true; }
    if (d.kind === 'create') { const end = shift ? snap45(d.from, p) : p; apply(d.ids, o => ({ start: gradientFraction(o, d.from), end: gradientFraction(o, end) })); return; }
    apply(d.ids, o => { const l = gradientLine(o)!, other = gradientPoints(o, { x1: l.start.x, y1: l.start.y, x2: l.end.x, y2: l.end.y }), q = shift ? snap45(d.kind === 'start' ? other.end : other.start, p) : p, at = gradientFraction(o, q); return d.kind === 'start' ? { start: at, end: l.end } : { start: l.start, end: at }; });
  }
  function up(pointerId: number) {
    const d = drag.current;
    if (!d || d.pointerId !== pointerId) return;
    drag.current = null; commitEdit();
    if (d.kind === 'create' && d.started) setMessage(`Degradê aplicado${d.ids.length > 1 ? ` em ${d.ids.length} objetos` : ''}. Arraste as alças para ajustar; clique na amostra da barra para editar as cores.`);
    else if (d.kind === 'create') setMessage('Degradê: arraste do ponto inicial ao final (Shift: 45°).');
  }
  const line = target?.fillGradient ? gradientLine(target) : null;
  const handles = target && line ? gradientPoints(target, { x1: line.start.x, y1: line.start.y, x2: line.end.x, y2: line.end.y }) : null;
  return { down, move, up, handles, radial: target?.fillGradient?.type === 'radial', isDragging: () => drag.current !== null };
}
