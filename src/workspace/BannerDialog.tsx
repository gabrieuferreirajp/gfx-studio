import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import { finishEditing } from '../state/useProjectFiles';
import { FINISHED_DEFAULT, applyBanner, bannerDefaults, bannerLayout, extendEdges, type BannerLayout, type BannerOptions, type EyeletEdge, type HemKind } from '../geometry/banner';
import { exportScene } from '../io/exporters';
import { rasterize } from './ExportDialog';
import { encode, pixelsOf } from './BitmapDialog';
import { readBlob } from './BlurDialog';
import { MAX_PAGE, type VectorDocument } from '../document/model';
import { fromUnit, toUnit, unitDefinitions, unitStep, type DocumentUnit } from '../document/units';
import type { Bounds } from '../geometry/objectTransforms';

/** Ferramentas › Configurar banner (bainha e ilhós): acabamento de lona e faixa, com prévia. */
export const openBanner = () => window.dispatchEvent(new CustomEvent('vectorstudio:banner'));
const hemLabels: [HemKind, string][] = [['stretch', 'Esticar as bordas'], ['mirror', 'Espelhar as bordas'], ['solid', 'Cor sólida']];
const edgeLabels: [EyeletEdge, string][] = [['corners', 'Cantos'], ['top', 'Topo'], ['bottom', 'Base'], ['left', 'Esquerda'], ['right', 'Direita']];
/** Bainha esticada/espelhada: o desenho da área acabada vira bitmap (até ~4000 px, 10 a 150 DPI) e as bordas são estendidas. */
async function hemImage(doc: VectorDocument, layout: BannerLayout, o: BannerOptions): Promise<string | undefined> {
  if (!o.hem || o.hem.kind === 'solid') return undefined;
  const f = layout.finished, dpi = Math.max(10, Math.min(150, 4000 * 96 / Math.max(layout.outer.width, layout.outer.height)));
  const blob = await rasterize({ objects: exportScene(doc, 'page', []).objects, area: f }, 'png', dpi, false, 1), pixels = await pixelsOf(await readBlob(blob));
  return encode(extendEdges(pixels, Math.max(1, Math.round(o.hem.size * pixels.width / f.width)), o.hem.kind), false);
}
function Length({ label, value, unit, min = 0, onChange }: { label: string; value: number; unit: DocumentUnit; min?: number; onChange: (v: number) => void }) {
  return <label className="settings-row">{label}<input type="number" min={toUnit(min, unit)} step={unitStep(unit)} value={Number(toUnit(value, unit).toPrecision(6))} onChange={e => { const v = fromUnit(Number(e.target.value), unit); if (Number.isFinite(v) && v >= min) onChange(v); }} /><span>{unitDefinitions[unit].short}</span></label>;
}
/** Prévia: borda da bainha, bainha (hachura = espelhar, riscos = esticar), borda acabada, área segura e ilhós. */
function Preview({ layout, o, source }: { layout: BannerLayout; o: BannerOptions; source: Bounds }) {
  const { outer: b, finished: f } = layout, m = Math.max(b.width, b.height) * 0.04, box = `${b.x - m} ${b.y - m} ${b.width + 2 * m} ${b.height + 2 * m}`;
  const hem = o.hem, band = `M${b.x} ${b.y}h${b.width}v${b.height}h${-b.width}Z M${f.x} ${f.y}v${f.height}h${f.width}v${-f.height}Z`;
  const step = hem ? Math.max(hem.size / 2, Math.max(b.width, b.height) / 80) : 1, streaks: string[] = [];
  if (hem?.kind === 'stretch') {
    for (let x = f.x; x <= f.x + f.width + 1e-6; x += step) streaks.push(`M${x} ${b.y}V${f.y}M${x} ${f.y + f.height}V${b.y + b.height}`);
    for (let y = f.y; y <= f.y + f.height + 1e-6; y += step) streaks.push(`M${b.x} ${y}H${f.x}M${f.x + f.width} ${y}H${b.x + b.width}`);
  }
  return <svg className="banner-preview" viewBox={box} role="img" aria-label="Prévia do banner">
    <defs><pattern id="banner-hatch" patternUnits="userSpaceOnUse" width={step} height={step} patternTransform="rotate(45)"><rect width={step} height={step} fill="#f3e9ff" /><line x1="0" y1="0" x2="0" y2={step} stroke="#8a63c9" strokeWidth={step / 4} /></pattern></defs>
    <rect x={b.x} y={b.y} width={b.width} height={b.height} fill="#fff" stroke="#999" strokeWidth="1" vectorEffect="non-scaling-stroke" />
    {hem && <path d={band} fillRule="evenodd" fill={hem.kind === 'solid' ? hem.color : hem.kind === 'mirror' ? 'url(#banner-hatch)' : '#eeeeee'} />}
    {streaks.length > 0 && <path d={streaks.join('')} stroke="#9a9a9a" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
    <rect x={source.x} y={source.y} width={source.width} height={source.height} fill="#dfe8f5" fillOpacity=".55" stroke="#7a8ca8" strokeWidth="1" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
    {o.guides && <rect x={f.x} y={f.y} width={f.width} height={f.height} fill="none" stroke="#ff00ff" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
    {o.guides && layout.safe && <rect {...layout.safe} fill="none" stroke="#0000ff" strokeWidth="1" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
    {o.eyelets && (layout.eyelets ?? []).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={o.eyelets!.diameter / 2} fill="#e8c766" stroke="#8b6b00" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
  </svg>;
}
export function BannerDialog() {
  const { document, selectedIds, dispatch, beginEdit, commitEdit, setMessage, fitToScreen, setSelection } = useEditor();
  const ref = useRef<HTMLDialogElement>(null), unit = document.unit ?? 'px';
  const [open, setOpen] = useState(false), [o, setO] = useState<BannerOptions>(bannerDefaults), [busy, setBusy] = useState(false);
  const [last, setLast] = useState({ hem: bannerDefaults().hem!, eyelets: bannerDefaults().eyelets!, guides: bannerDefaults().guides!, finished: FINISHED_DEFAULT });
  useEffect(() => { const show = () => setOpen(true); window.addEventListener('vectorstudio:banner', show); return () => window.removeEventListener('vectorstudio:banner', show); }, []);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  // Fechada, não calcula nada (a janela é desenhada a cada mudança do editor, inclusive ao arrastar).
  if (!open) return <dialog ref={ref} className="workspace-settings blur-dialog banner-dialog" aria-label="Configurar banner (bainha e ilhós)" />;
  const hasSelection = selectedIds.length > 0, sourceKind = o.source === 'selection' && hasSelection ? 'selection' : 'page';
  let source: Bounds = { x: 0, y: 0, ...document.artboard };
  if (sourceKind === 'selection') { try { source = exportScene(document, 'selection', selectedIds).area; } catch { /* nada imprimível selecionado: usa a página */ } }
  const opts = { ...o, source: sourceKind } as BannerOptions, layout = bannerLayout(source, opts), set = (patch: Partial<BannerOptions>) => setO(v => ({ ...v, ...patch }));
  const toggle = <K extends 'hem' | 'eyelets' | 'guides' | 'finished'>(key: K, on: boolean) => { if (!on && o[key]) setLast(l => ({ ...l, [key]: o[key] })); set({ [key]: on ? last[key] : undefined } as Partial<BannerOptions>); };
  const e = o.eyelets, setEyelets = (patch: Partial<NonNullable<BannerOptions['eyelets']>>) => e && set({ eyelets: { ...e, ...patch } });
  const nothing = !o.hem && !o.eyelets && !o.guides && !o.finished, tooBig = layout.outer.width > MAX_PAGE || layout.outer.height > MAX_PAGE || layout.outer.width < 1 || layout.outer.height < 1;
  const noFit = !!o.eyelets && !layout.eyelets, close = () => setOpen(false), u = unitDefinitions[unit].short, fmt = (v: number) => Number(toUnit(v, unit).toFixed(2)).toLocaleString('pt-BR');
  async function apply() {
    if (noFit) { setMessage('Os ilhós não cabem: a distância até a borda acabada passa da metade da largura ou da altura.'); return; }
    if (tooBig) { setMessage('O banner fica maior que o tamanho máximo de página (100 m).'); return; }
    finishEditing(); setBusy(true);
    try {
      const r = applyBanner(document, source, opts, await hemImage(document, layout, opts));
      commitEdit(); beginEdit();
      if (r.pages) dispatch({ type: 'set-pages', document: { objects: r.objects, pages: r.pages, page: document.page } });
      dispatch({ type: 'set-layers', layers: r.layers, activeLayer: r.activeLayer, objects: r.objects });
      dispatch({ type: 'set-document', artboard: r.artboard });
      dispatch({ type: 'set-guides', guides: r.guides });
      commitEdit(); setSelection([]); fitToScreen();
      setMessage(`Banner configurado: ${fmt(r.artboard.width)} × ${fmt(r.artboard.height)} ${u}${opts.eyelets ? `, ${r.eyelets} ilhós` : ''}. Camada Acabamento não imprime. Ctrl+Z desfaz.`); close();
    } catch (err) { setMessage(err instanceof Error ? err.message : 'Não foi possível configurar o banner.'); }
    finally { setBusy(false); }
  }
  const title = 'Configurar banner (bainha e ilhós)';
  return <dialog ref={ref} className="workspace-settings blur-dialog banner-dialog" aria-label={title} onCancel={ev => { ev.preventDefault(); close(); }} onKeyDown={ev => ev.stopPropagation()}>
    {open && <form noValidate onSubmit={ev => { ev.preventDefault(); void apply(); }}>
      <header className="blur-header"><h2>{title}</h2><button type="button" className="dock-close" aria-label={`Fechar ${title}`} onClick={close}><X size={14} /></button></header>
      <div className="blur-body">
        <div className="banner-side">
          <div className="blur-preview-box banner-preview-box"><Preview layout={layout} o={opts} source={source} /></div>
          {noFit && <p className="form-error" role="alert">Os ilhós não cabem nesta área.</p>}
          <p className="muted">Página final: {fmt(layout.outer.width)} × {fmt(layout.outer.height)} {u}{o.eyelets && layout.eyelets ? ` · ${layout.eyelets.length} ilhós` : ''}</p>
        </div>
        <div className="blur-controls">
          <div className="blur-buttons"><button type="submit" className="primary" disabled={busy || nothing || noFit || tooBig}>{busy ? 'Aplicando…' : 'OK'}</button><button type="button" onClick={close}>Cancelar</button>
            <button type="button" title="Bainha de 25,4 mm esticada, ilhós de 19,05 mm a 12,7 mm da borda acabada e no máximo 609,6 mm entre eles, guias com área segura de 25,4 mm" onClick={() => setO(v => ({ ...bannerDefaults(), source: v.source, finished: v.finished }))}>Padrões do banner</button></div>
          <label className="blur-select">Origem:<select value={sourceKind} onChange={ev => set({ source: ev.target.value as BannerOptions['source'] })}><option value="page">Página</option><option value="selection" disabled={!hasSelection}>Seleção</option></select></label>
          <fieldset className="blur-group"><legend><label className="settings-check"><input type="checkbox" checked={!!o.finished} onChange={ev => toggle('finished', ev.target.checked)} />Tamanho final</label></legend>
            {o.finished && <><Length label="Largura" value={o.finished.width} unit={unit} min={1} onChange={v => set({ finished: { ...o.finished!, width: v } })} /><Length label="Altura" value={o.finished.height} unit={unit} min={1} onChange={v => set({ finished: { ...o.finished!, height: v } })} /></>}
            {!o.finished && <p className="muted">Sem tamanho final, a borda acabada é a origem.</p>}</fieldset>
          <fieldset className="blur-group"><legend><label className="settings-check"><input type="checkbox" checked={!!o.hem} onChange={ev => toggle('hem', ev.target.checked)} />Bainha</label></legend>
            {o.hem && <><label className="blur-select">Borda:<select value={o.hem.kind} onChange={ev => set({ hem: { ...o.hem!, kind: ev.target.value as HemKind } })}>{hemLabels.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              {o.hem.kind === 'solid' && <input type="color" aria-label="Cor da bainha" value={o.hem.color} onChange={ev => set({ hem: { ...o.hem!, color: ev.target.value } })} />}</label>
              <Length label="Largura" value={o.hem.size} unit={unit} min={0.1} onChange={v => set({ hem: { ...o.hem!, size: v } })} /></>}</fieldset>
          <fieldset className="blur-group"><legend><label className="settings-check"><input type="checkbox" checked={!!e} onChange={ev => toggle('eyelets', ev.target.checked)} />Ilhós</label></legend>
            {e && <><Length label="Diâmetro" value={e.diameter} unit={unit} min={0.1} onChange={v => setEyelets({ diameter: v })} />
              <Length label="Centro até a borda acabada" value={e.inset} unit={unit} onChange={v => setEyelets({ inset: v })} />
              <label className="blur-select">Distribuição:<select value={e.mode} onChange={ev => setEyelets({ mode: ev.target.value as 'spacing' | 'count' })}><option value="spacing">No máximo esta distância entre ilhós</option><option value="count">Quantidade por lado</option></select></label>
              {e.mode === 'spacing' ? <Length label="Distância máxima" value={e.spacing} unit={unit} min={1} onChange={v => setEyelets({ spacing: v })} />
                : <label className="settings-row">Por lado (com os cantos)<input type="number" min={2} max={1000} value={e.count} onChange={ev => { const v = Math.round(Number(ev.target.value)); if (v >= 2 && v <= 1000) setEyelets({ count: v }); }} /></label>}
              <div className="banner-edges" role="group" aria-label="Lados com ilhós">{edgeLabels.map(([k, l]) => <label key={k} className="settings-check"><input type="checkbox" checked={e.edges[k]} onChange={ev => setEyelets({ edges: { ...e.edges, [k]: ev.target.checked } })} />{l}</label>)}</div>
              <label className="settings-check"><input type="checkbox" checked={e.dot} onChange={ev => setEyelets({ dot: ev.target.checked })} />Imprimir ponto no centro de cada ilhós</label></>}</fieldset>
          <fieldset className="blur-group"><legend><label className="settings-check"><input type="checkbox" checked={!!o.guides} onChange={ev => toggle('guides', ev.target.checked)} />Guias de acabamento</label></legend>
            {o.guides && <><Length label="Área segura" value={o.guides.safe} unit={unit} onChange={v => set({ guides: { safe: v } })} />
              <p className="muted">Borda da bainha (página toda), Borda acabada (fio magenta) e Área segura (tracejado azul).</p></>}</fieldset>
          <p className="muted">Guias e aros dos ilhós vão para a camada Acabamento, que não imprime; bainha e pontos dos ilhós ficam na camada Bainha. Tudo em um passo de Desfazer.</p>
        </div>
      </div>
    </form>}
  </dialog>;
}
