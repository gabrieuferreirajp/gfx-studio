import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import { finishEditing } from '../state/useProjectFiles';
import { applyNoise, instantNoises, noiseDefaults, noiseLabels, type NoiseKind, type NoiseParams } from '../bitmap/noiseFilters';
import { runNoise } from '../bitmap/noiseClient';
import type { Pixels } from '../bitmap/bitmapEffects';
import { encode, pixelsOf } from './BitmapDialog';
import { exportScene } from '../io/exporters';
import { rasterize } from './ExportDialog';
import { Choice, Slider, rasterizeSelection, readBlob } from './BlurDialog';

/** Efeitos › Ruído › …: abre a janela do filtro (ou aplica direto em Remover manchas). */
export const openNoise = (kind: NoiseKind) => window.dispatchEvent(new CustomEvent('vectorstudio:noise', { detail: kind }));
const DPI = 300;
export function NoiseDialog() {
  const { document, selectedIds, dispatch, commitEdit, setMessage, setSelection } = useEditor();
  const ref = useRef<HTMLDialogElement>(null), preview = useRef<HTMLCanvasElement>(null);
  const [kind, setKind] = useState<NoiseKind | null>(null), [params, setParams] = useState<NoiseParams>({}), [show, setShow] = useState(true), [busy, setBusy] = useState(false), [base, setBase] = useState<{ pixels: Pixels; scale: number } | null>(null);
  const latest = useRef({ document, selectedIds }); latest.current = { document, selectedIds };
  const image = document.objects.find(o => o.type === 'image' && selectedIds.includes(o.id) && o.src);
  const vectors = !image && selectedIds.length > 0;
  /** Aplica o filtro: no bitmap selecionado ou, se forem vetores, depois de convertê-los em bitmap. */
  async function apply(k: NoiseKind, p: NoiseParams) {
    const { document: doc, selectedIds: ids } = latest.current, target = doc.objects.find(o => o.type === 'image' && ids.includes(o.id) && o.src);
    if (!target && !ids.length) { setMessage('Selecione um bitmap ou objetos para aplicar o ruído.'); return false; }
    finishEditing(); setBusy(true);
    try {
      let objects = doc.objects, bitmap = target, note = '';
      if (!bitmap) { const r = await rasterizeSelection(doc, ids, 0); objects = r.objects; bitmap = r.bitmap; note = ' Os vetores viraram bitmap (300 DPI), como no Photoshop.'; }
      const out = await runNoise(await pixelsOf(bitmap.src!), k, p), src = encode(out, bitmap.src!.startsWith('data:image/jpeg'));
      commitEdit(); dispatch({ type: 'set-objects', objects: objects.map(o => o.id === bitmap!.id ? { ...bitmap!, src } : o) }); commitEdit();
      setSelection([bitmap.id]); setMessage(`${noiseLabels[k]} aplicado.${note} Ctrl+Z desfaz.`);
      return true;
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Não foi possível aplicar o filtro.'); return false; }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const open = (e: Event) => {
      const k = (e as CustomEvent<NoiseKind>).detail;
      if (instantNoises.includes(k)) { void apply(k, {}); return; }
      setKind(k); setParams({ ...noiseDefaults[k], seed: Math.floor(Math.random() * 2 ** 31) }); setShow(true);
    };
    window.addEventListener('vectorstudio:noise', open); return () => window.removeEventListener('vectorstudio:noise', open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { const d = ref.current; if (!d) return; if (kind && !d.open) d.showModal(); if (!kind && d.open) d.close(); }, [kind]);
  // Pré-visualização: o bitmap (ou os vetores rasterizados) reduzido a até 360 px; raios na mesma escala.
  useEffect(() => {
    setBase(null); if (!kind) return; let cancelled = false;
    (async () => {
      let src = image?.src, full = 0;
      if (!src) { const scene = exportScene(document, 'selection', selectedIds); src = await readBlob(await rasterize(scene, 'png', 96, true, 1)); full = Math.max(scene.area.width, scene.area.height) * DPI / 96; }
      const pixels = await pixelsOf(src, 360), natural = full || await new Promise<number>(r => { const i = new Image(); i.onload = () => r(Math.max(i.naturalWidth, i.naturalHeight)); i.onerror = () => r(Math.max(pixels.width, pixels.height)); i.src = src!; });
      if (!cancelled) setBase({ pixels, scale: Math.max(pixels.width, pixels.height) / Math.max(1, natural) });
    })().catch(() => setBase(null));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, image?.src, selectedIds.join('|')]);
  useEffect(() => {
    const canvas = preview.current; if (!canvas || !base || !kind) return;
    const timer = window.setTimeout(() => {
      const out = show ? applyNoise({ ...base.pixels, data: new Uint8ClampedArray(base.pixels.data) }, kind, params, base.scale) : base.pixels;
      canvas.width = out.width; canvas.height = out.height; canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [base, kind, params, show]);
  const close = () => setKind(null), set = (patch: NoiseParams) => setParams(p => ({ ...p, ...patch })), p = params;
  return <dialog ref={ref} className="workspace-settings blur-dialog noise-dialog" aria-label={kind ? noiseLabels[kind] : 'Ruído'} onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}>
    {kind && <form onSubmit={e => { e.preventDefault(); void apply(kind, params).then(ok => { if (ok) close(); }); }}>
      <header className="blur-header"><h2>{noiseLabels[kind]}</h2><button type="button" className="dock-close" aria-label={`Fechar ${noiseLabels[kind]}`} onClick={close}><X size={14} /></button></header>
      <div className="blur-body">
        <div className="blur-preview-box">{base ? <canvas ref={preview} className="blur-preview" aria-label="Pré-visualização do ruído" /> : <p className="muted">{image || vectors ? 'Preparando a pré-visualização…' : 'Selecione um bitmap ou objetos.'}</p>}</div>
        <div className="blur-controls">
          <div className="blur-buttons"><button type="submit" className="primary" disabled={busy || (!image && !vectors)}>{busy ? 'Aplicando…' : 'OK'}</button><button type="button" onClick={close}>Cancelar</button>
            <label className="settings-check"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />Visualizar</label></div>
          {vectors && <p className="dialog-warning">Os objetos selecionados serão convertidos em bitmap (300 DPI) para receber o filtro, como o Photoshop faz ao rasterizar.</p>}
          {kind === 'add' && <>
            <Slider label="Quantidade" value={p.amount ?? 12.5} min={0.1} max={400} step={0.1} unit="%" onChange={v => set({ amount: v })} />
            <Choice label="Distribuição" value={p.distribution ?? 'uniform'} options={[['uniform', 'Uniforme'], ['gaussian', 'Gaussiana']]} onChange={v => set({ distribution: v })} />
            <label className="settings-check"><input type="checkbox" checked={!!p.monochrome} onChange={e => set({ monochrome: e.target.checked })} />Monocromático</label>
            <button type="button" onClick={() => set({ seed: Math.floor(Math.random() * 2 ** 31) })} title="Sorteia outro desenho de grãos">Novo sorteio</button></>}
          {kind === 'reduce' && <>
            <Slider label="Intensidade" value={p.strength ?? 6} min={0} max={10} unit="" onChange={v => set({ strength: v })} />
            <Slider label="Preservar detalhes" value={p.preserve ?? 60} min={0} max={100} unit="%" onChange={v => set({ preserve: v })} />
            <Slider label="Reduzir ruído da cor" value={p.colorNoise ?? 45} min={0} max={100} unit="%" onChange={v => set({ colorNoise: v })} />
            <Slider label="Detalhes de nitidez" value={p.sharpen ?? 25} min={0} max={100} unit="%" onChange={v => set({ sharpen: v })} /></>}
          {kind === 'median' && <Slider label="Raio" value={p.radius ?? 3} min={1} max={200} unit="pixels" onChange={v => set({ radius: v })} />}
          {kind === 'dust' && <><Slider label="Raio" value={p.radius ?? 1} min={1} max={100} unit="pixels" onChange={v => set({ radius: v })} />
            <Slider label="Limiar" value={p.threshold ?? 0} min={0} max={255} unit="níveis" onChange={v => set({ threshold: v })} /></>}
        </div>
      </div>
    </form>}
  </dialog>;
}
