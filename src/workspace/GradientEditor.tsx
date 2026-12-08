import { useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { alphaAt, gradientPresets, presetRecipe, recipeCss, type GradientRecipe } from '../document/gradientStops';
import { colorAt } from '../document/paint';
import { ColorPicker } from './ColorPicker';
import { paintStore } from '../components/usePaintBrush';

const CUSTOM = 'vectorstudio.gradientPresets';
type Custom = { name: string; recipe: GradientRecipe };
function loadCustom(): Custom[] { try { const v = JSON.parse(localStorage.getItem(CUSTOM) ?? '[]'); return Array.isArray(v) ? v.filter(p => p && typeof p.name === 'string' && Array.isArray(p.recipe?.colors) && Array.isArray(p.recipe?.alphas)) : []; } catch { return []; } }
let custom = loadCustom();
const customListeners = new Set<() => void>();
const customStore = { get: () => custom, set: (next: Custom[]) => { custom = next; try { localStorage.setItem(CUSTOM, JSON.stringify(next)); } catch { /* preferências indisponíveis */ } customListeners.forEach(l => l()); }, subscribe: (l: () => void) => { customListeners.add(l); return () => { customListeners.delete(l); }; } };
const round = (v: number) => Math.round(v * 1000) / 1000;
type Selected = { kind: 'color' | 'alpha'; index: number };

/** Grade de predefinições (Photoshop): as prontas e as salvas pelo usuário. */
export function GradientPresets({ onPick, current }: { onPick: (r: GradientRecipe) => void; current?: GradientRecipe }) {
  const saved = useSyncExternalStore(customStore.subscribe, customStore.get), paint = useSyncExternalStore(paintStore.subscribe, paintStore.get);
  return <div className="gradient-presets" role="listbox" aria-label="Predefinições de degradê">
    {gradientPresets.map(p => { const r = presetRecipe(p, paint.color, paint.background); return <button type="button" key={p.name} role="option" aria-selected={false} className="gradient-preset" title={p.name} aria-label={p.name} onClick={() => onPick(r)}><span style={{ background: recipeCss(r, 135) }} /></button>; })}
    {saved.map((p, i) => <span key={i} className="gradient-preset-wrap"><button type="button" role="option" aria-selected={false} className="gradient-preset" title={p.name} aria-label={p.name} onClick={() => onPick(p.recipe)}><span style={{ background: recipeCss(p.recipe, 135) }} /></button><button type="button" className="gradient-preset-remove" aria-label={`Remover a predefinição ${p.name}`} title="Remover predefinição" onClick={() => customStore.set(saved.filter((_, k) => k !== i))}><X size={9} /></button></span>)}
    {current && <button type="button" className="gradient-preset gradient-preset-add" title="Salvar o degradê atual como predefinição" aria-label="Salvar o degradê atual como predefinição" onClick={() => customStore.set([...saved, { name: `Degradê ${saved.length + 1}`, recipe: current }])}><Plus size={14} /></button>}
  </div>;
}

/**
 * Editor de degradê no estilo do Photoshop: pontos de opacidade em cima da barra, pontos de cor embaixo.
 * Clique numa faixa vazia adiciona um ponto; arraste para mover; arraste para longe da barra (ou Delete) para excluir.
 */
export function GradientEditor({ recipe, onChange }: { recipe: GradientRecipe; onChange: (r: GradientRecipe) => void }) {
  const bar = useRef<HTMLDivElement>(null), latest = useRef(recipe);
  latest.current = recipe;
  const [sel, setSel] = useState<Selected>({ kind: 'color', index: 0 });
  const list = sel.kind === 'color' ? recipe.colors : recipe.alphas, current = list[Math.min(sel.index, list.length - 1)], index = Math.min(sel.index, list.length - 1);
  const min = (kind: Selected['kind']) => kind === 'color' ? 1 : 1;
  const position = (clientX: number) => { const r = bar.current!.getBoundingClientRect(); return round(Math.max(0, Math.min(1, (clientX - r.left) / r.width))); };
  const update = (kind: Selected['kind'], i: number, patch: Partial<{ offset: number; color: string; opacity: number }>) => {
    const r = latest.current, next = kind === 'color' ? { ...r, colors: r.colors.map((c, k) => k === i ? { ...c, ...patch } as typeof c : c) } : { ...r, alphas: r.alphas.map((a, k) => k === i ? { ...a, ...patch } as typeof a : a) };
    latest.current = next; onChange(next);
  };
  const remove = (kind: Selected['kind'], i: number) => {
    const r = latest.current, items = kind === 'color' ? r.colors : r.alphas;
    if (items.length <= min(kind)) return;
    const next = kind === 'color' ? { ...r, colors: r.colors.filter((_, k) => k !== i) } : { ...r, alphas: r.alphas.filter((_, k) => k !== i) };
    latest.current = next; onChange(next); setSel({ kind, index: 0 });
  };
  function add(kind: Selected['kind'], clientX: number) {
    const t = position(clientX), r = latest.current;
    if (kind === 'color') { if (r.colors.length >= 32) return; const color = colorAt(r.colors.map(c => ({ ...c })), t).color; onChange({ ...r, colors: [...r.colors, { offset: t, color }] }); setSel({ kind, index: r.colors.length }); }
    else { if (r.alphas.length >= 32) return; onChange({ ...r, alphas: [...r.alphas, { offset: t, opacity: Math.round(alphaAt(r.alphas, t) * 100) / 100 }] }); setSel({ kind, index: r.alphas.length }); }
  }
  function drag(event: ReactPointerEvent<HTMLButtonElement>, kind: Selected['kind'], i: number) {
    event.preventDefault(); event.stopPropagation(); setSel({ kind, index: i });
    const el = event.currentTarget, startY = event.clientY; el.setPointerCapture(event.pointerId); el.focus();
    let away = false;
    const move = (e: PointerEvent) => {
      // Photoshop: puxar o ponto para longe da barra o remove (ao soltar); voltar perto cancela.
      away = Math.abs(e.clientY - startY) > 36 && (kind === 'color' ? latest.current.colors : latest.current.alphas).length > min(kind);
      el.classList.toggle('is-removing', away);
      if (!away) update(kind, i, { offset: position(e.clientX) });
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.classList.remove('is-removing'); if (away) remove(kind, i); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  const keys = (e: React.KeyboardEvent, kind: Selected['kind'], i: number, offset: number) => {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(kind, i); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const d = (e.shiftKey ? 0.1 : 0.01) * (e.key === 'ArrowLeft' ? -1 : 1); update(kind, i, { offset: round(Math.max(0, Math.min(1, offset + d))) }); }
  };
  const gray = (o: number) => { const v = Math.round(255 * (1 - o)); return `rgb(${v},${v},${v})`; };
  return <div className="gradient-editor">
    <div className="gradient-editor-bar">
      <div className="gradient-stop-row is-alpha" title="Clique para adicionar um ponto de opacidade" onPointerDown={e => { if (e.target === e.currentTarget) add('alpha', e.clientX); }}>
        {recipe.alphas.map((a, i) => <button type="button" key={i} className={`gradient-pin is-alpha ${sel.kind === 'alpha' && index === i ? 'active' : ''}`} style={{ left: `${a.offset * 100}%`, ['--pin' as string]: gray(a.opacity) }} aria-label={`Ponto de opacidade ${i + 1}: ${Math.round(a.opacity * 100)}% em ${Math.round(a.offset * 100)}%`} title="Arraste para mover · puxe para longe da barra ou Delete para excluir" onPointerDown={e => drag(e, 'alpha', i)} onKeyDown={e => keys(e, 'alpha', i, a.offset)} />)}
      </div>
      <div ref={bar} className="gradient-editor-strip"><span style={{ background: recipeCss(recipe) }} /></div>
      <div className="gradient-stop-row is-color" title="Clique para adicionar um ponto de cor" onPointerDown={e => { if (e.target === e.currentTarget) add('color', e.clientX); }}>
        {recipe.colors.map((c, i) => <button type="button" key={i} className={`gradient-pin is-color ${sel.kind === 'color' && index === i ? 'active' : ''}`} style={{ left: `${c.offset * 100}%`, ['--pin' as string]: c.color }} aria-label={`Ponto de cor ${i + 1}: ${c.color.toUpperCase()} em ${Math.round(c.offset * 100)}%`} title="Arraste para mover · puxe para longe da barra ou Delete para excluir" onPointerDown={e => drag(e, 'color', i)} onKeyDown={e => keys(e, 'color', i, c.offset)} />)}
      </div>
    </div>
    <p className="gradient-hint">Em cima: opacidade · Embaixo: cor. Clique numa faixa vazia para adicionar; arraste para mover; puxe para fora da barra para excluir.</p>
    <fieldset className="gradient-editor-stop">
      <legend>{sel.kind === 'color' ? 'Ponto de cor' : 'Ponto de opacidade'}</legend>
      {sel.kind === 'alpha' && current && <label className="gradient-field">Opacidade<input type="range" min={0} max={100} value={Math.round((current as { opacity: number }).opacity * 100)} aria-label="Opacidade do ponto" onChange={e => update('alpha', index, { opacity: Number(e.target.value) / 100 })} /><span className="unit-input"><input type="number" min={0} max={100} value={Math.round((current as { opacity: number }).opacity * 100)} aria-label="Opacidade do ponto (%)" onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) update('alpha', index, { opacity: Math.max(0, Math.min(100, v)) / 100 }); }} />%</span></label>}
      {current && <label className="gradient-field">Local<span className="unit-input"><input type="number" min={0} max={100} step={1} value={Math.round(current.offset * 1000) / 10} aria-label="Local do ponto (%)" onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) update(sel.kind, index, { offset: Math.max(0, Math.min(100, v)) / 100 }); }} />%</span></label>}
      <button type="button" className="icon-text" disabled={list.length <= min(sel.kind)} onClick={() => remove(sel.kind, index)} title="Excluir o ponto escolhido (Delete)"><Trash2 size={14} />Excluir</button>
      {sel.kind === 'color' && current && <ColorPicker value={(current as { color: string }).color} onChange={c => update('color', index, { color: c })} label="Cor do ponto" />}
    </fieldset>
  </div>;
}
