import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import { finishEditing } from '../state/useProjectFiles';
import { cutLineDefaults, cutLineError, cutLineObjects, type CutLineOptions } from '../geometry/cutLine';
import { fromUnit, toUnit, unitDefinitions, unitStep, type DocumentUnit } from '../document/units';

/** Ferramentas › Linha de corte (CutContour): contorno com sangria na cor especial, para a plotter de recorte. */
export const openCutLine = () => window.dispatchEvent(new CustomEvent('vectorstudio:cut-line'));
function Length({ label, value, unit, onChange }: { label: string; value: number; unit: DocumentUnit; onChange: (v: number) => void }) {
  return <label className="settings-row">{label}<input type="number" min={0} step={unitStep(unit)} value={Number(toUnit(value, unit).toPrecision(6))} onChange={e => { const v = fromUnit(Number(e.target.value), unit); if (Number.isFinite(v) && v >= 0) onChange(v); }} /><span>{unitDefinitions[unit].short}</span></label>;
}
export function CutLineDialog() {
  const { document, selectedIds, dispatch, beginEdit, commitEdit, setMessage, setSelection } = useEditor();
  const ref = useRef<HTMLDialogElement>(null), unit = document.unit ?? 'px';
  const [open, setOpen] = useState(false), [o, setO] = useState<CutLineOptions>(cutLineDefaults);
  useEffect(() => { const show = () => setOpen(true); window.addEventListener('vectorstudio:cut-line', show); return () => window.removeEventListener('vectorstudio:cut-line', show); }, []);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  const title = 'Linha de corte (CutContour)';
  // Fechada, não calcula nada (a janela é desenhada a cada mudança do editor, inclusive ao arrastar).
  if (!open) return <dialog ref={ref} className="workspace-settings blur-dialog" aria-label={title} />;
  const close = () => setOpen(false), error = cutLineError(document.objects, selectedIds), set = (patch: Partial<CutLineOptions>) => setO(v => ({ ...v, ...patch }));
  function apply() {
    try {
      finishEditing();
      const made = cutLineObjects(document.objects, selectedIds, o);
      commitEdit(); beginEdit();
      dispatch({ type: 'set-objects', objects: [...document.objects, ...made] });
      commitEdit(); setSelection(made.map(m => m.id));
      setMessage(`${made.length === 1 ? 'Linha de corte criada' : `${made.length} linhas de corte criadas`} na cor especial CutContour (sai com esse nome no PDF e no EPS). Ctrl+Z desfaz.`); close();
    } catch (err) { setMessage(err instanceof Error ? err.message : 'Não foi possível criar a linha de corte.'); }
  }
  return <dialog ref={ref} className="workspace-settings blur-dialog" aria-label={title} onCancel={ev => { ev.preventDefault(); close(); }} onKeyDown={ev => ev.stopPropagation()}>
    <form noValidate onSubmit={ev => { ev.preventDefault(); apply(); }}>
      <header className="blur-header"><h2>{title}</h2><button type="button" className="dock-close" aria-label={`Fechar ${title}`} onClick={close}><X size={14} /></button></header>
      <div className="blur-body">
        <div className="blur-controls">
          <div className="blur-buttons"><button type="submit" className="primary" disabled={!!error}>Criar</button><button type="button" onClick={close}>Cancelar</button></div>
          {error ? <p className="form-error" role="alert">{error}</p> : <p className="muted">{selectedIds.length} objeto(s) selecionado(s).</p>}
          <Length label="Sangria (distância da arte)" value={o.bleed} unit={unit} onChange={v => set({ bleed: v })} />
          <label className="blur-select">Cantos:<select value={o.join} onChange={ev => set({ join: ev.target.value as CutLineOptions['join'] })}><option value="round">Redondos</option><option value="miter">Retos (esquadria)</option><option value="bevel">Chanfrados</option></select></label>
          <label className="settings-check"><input type="checkbox" checked={o.merge} onChange={ev => set({ merge: ev.target.checked })} />Uma linha só em volta de tudo (junta peças sobrepostas ou próximas)</label>
          <label className="blur-select">Furos internos:<select value={o.holes} onChange={ev => set({ holes: ev.target.value as CutLineOptions['holes'] })}><option value="keep">Cortar também</option><option value="remove">Ignorar (só o contorno de fora)</option></select></label>
          <p className="muted">A linha é um caminho sem preenchimento na cor especial CutContour. A arte original não muda.</p>
        </div>
      </div>
    </form>
  </dialog>;
}
