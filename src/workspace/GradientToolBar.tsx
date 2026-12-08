import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import { gradientToolStore, regradient, type GradientToolOptions } from '../components/useFillGradientTool';
import { recipeCss, type GradientRecipe, type GradientStyle } from '../document/gradientStops';
import { GradientEditor, GradientPresets } from './GradientEditor';
import { useDialogDrag } from './useDialogDrag';

const styleIcon = (s: GradientStyle) => <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><defs>
  <linearGradient id="gt-l"><stop offset="0" stopColor="currentColor" /><stop offset="1" stopColor="currentColor" stopOpacity=".05" /></linearGradient>
  <radialGradient id="gt-r"><stop offset="0" stopColor="currentColor" /><stop offset="1" stopColor="currentColor" stopOpacity=".05" /></radialGradient>
  <linearGradient id="gt-f"><stop offset="0" stopColor="currentColor" stopOpacity=".05" /><stop offset=".5" stopColor="currentColor" /><stop offset="1" stopColor="currentColor" stopOpacity=".05" /></linearGradient></defs>
  <rect x="2" y="2" width="16" height="16" fill={s === 'linear' ? 'url(#gt-l)' : s === 'radial' ? 'url(#gt-r)' : 'url(#gt-f)'} stroke="currentColor" strokeWidth="1" /></svg>;
const styles: [GradientStyle, string][] = [['linear', 'Degradê linear'], ['radial', 'Degradê radial'], ['reflected', 'Degradê refletido (espelhado a partir do início)']];

/** Muda as opções da ferramenta e refaz, na hora, o degradê dos objetos selecionados que já têm degradê (Photoshop). */
function useGradientOptions() {
  const o = useSyncExternalStore(gradientToolStore.subscribe, gradientToolStore.get), { document, selectedIds, dispatch, amend, commitEdit } = useEditor();
  const hasGradient = document.objects.some(x => selectedIds.includes(x.id) && x.fillGradient);
  const change = (patch: Partial<GradientToolOptions>, record = true) => {
    gradientToolStore.set(patch);
    if (!hasGradient) return;
    const objects = regradient(document.objects, selectedIds);
    // Prévia (editor aberto) não entra no histórico; o OK grava uma vez só.
    if (!record) { amend({ type: 'set-objects', objects }); return; }
    commitEdit(); dispatch({ type: 'set-objects', objects }); commitEdit();
  };
  return { o, change, hasGradient };
}

/** Barra de propriedades da ferramenta Degradê: amostra (abre o editor), predefinições, tipo, inverter e opacidade. */
export function GradientToolControls() {
  const { o, change, hasGradient } = useGradientOptions(), [presets, setPresets] = useState(false), [editing, setEditing] = useState(false), anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (!presets) return; const away = (e: PointerEvent) => { if (!anchor.current?.contains(e.target as Node)) setPresets(false); }, key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPresets(false); }; window.addEventListener('pointerdown', away, true); window.addEventListener('keydown', key); return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key); }; }, [presets]);
  return <span className="gradient-tool-controls">
    <span ref={anchor} className="gradient-tool-picker">
      <button type="button" className="gradient-tool-swatch" title="Clique para editar o degradê" aria-label="Editar degradê" onClick={() => setEditing(true)}><span style={{ background: recipeCss(o.recipe) }} /></button>
      <button type="button" className="gradient-tool-more" aria-label="Predefinições de degradê" aria-haspopup="listbox" aria-expanded={presets} title="Predefinições" onClick={() => setPresets(v => !v)}><ChevronDown size={12} /></button>
      {presets && <div className="gradient-tool-popover"><GradientPresets current={o.recipe} onPick={r => { change({ recipe: r }); setPresets(false); }} /></div>}
    </span>
    <span className="icon-group" role="radiogroup" aria-label="Tipo de degradê">{styles.map(([id, label]) => <button type="button" key={id} role="radio" aria-checked={o.style === id} className={o.style === id ? 'active' : ''} aria-label={label} title={label} onClick={() => change({ style: id })}>{styleIcon(id)}</button>)}</span>
    <label className="settings-check" title="Inverter a ordem das cores"><input type="checkbox" checked={o.reverse} onChange={e => change({ reverse: e.target.checked })} />Inverter</label>
    <label className="gradient-tool-opacity">Opacidade<input type="number" min={1} max={100} value={o.opacity} aria-label="Opacidade do degradê (%)" onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 1 && v <= 100) change({ opacity: v }); }} />%</label>
    <span className="gradient-tool-hint">{hasGradient ? 'As mudanças valem para o degradê selecionado.' : 'Arraste sobre o objeto do início ao fim (Shift: 45°).'}</span>
    {editing && <GradientEditorDialog close={() => setEditing(false)} />}
  </span>;
}

/** Editor de degradê (Photoshop): predefinições, pontos de opacidade e de cor; o objeto selecionado acompanha ao vivo. */
export function GradientEditorDialog({ close }: { close: () => void }) {
  const { o, change } = useGradientOptions(), { amend, document } = useEditor(), ref = useRef<HTMLDialogElement>(null), move = useDialogDrag();
  const original = useRef({ recipe: o.recipe, objects: document.objects }), done = useRef(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  const preview = (recipe: GradientRecipe) => change({ recipe }, false);
  const cancel = () => { if (!done.current) { done.current = true; gradientToolStore.set({ recipe: original.current.recipe }); amend({ type: 'set-objects', objects: original.current.objects }); } close(); };
  const ok = () => { done.current = true; const recipe = gradientToolStore.get().recipe; amend({ type: 'set-objects', objects: original.current.objects }); change({ recipe }); close(); };
  return <dialog ref={ref} className="workspace-settings gradient-editor-dialog" aria-label="Editor de degradê" style={move.style} onCancel={e => { e.preventDefault(); cancel(); }}>
    <form method="dialog" onSubmit={e => { e.preventDefault(); ok(); }}>
      <header {...move.handle}><h2>Editor de degradê</h2></header>
      <h3>Predefinições</h3>
      <GradientPresets current={o.recipe} onPick={preview} />
      <GradientEditor recipe={o.recipe} onChange={preview} />
      <footer><span className="paint-dialog-buttons"><button type="submit" className="primary">OK</button><button type="button" onClick={cancel}>Cancelar</button></span></footer>
    </form>
  </dialog>;
}
