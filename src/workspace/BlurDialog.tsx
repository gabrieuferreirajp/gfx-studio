import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import { finishEditing } from '../state/useProjectFiles';
import { applyBlur, blurDefaults, blurLabels, blurShapes, blurSpread, instantBlurs, type BlurKind, type BlurParams, type BlurShape } from '../bitmap/blurFilters';
import { runBlur } from '../bitmap/blurClient';
import type { Pixels } from '../bitmap/bitmapEffects';
import { encode, pixelsOf } from './BitmapDialog';
import { exportScene } from '../io/exporters';
import { rasterize } from './ExportDialog';
import { clipContents } from '../geometry/objectTransforms';
import { MAX_FILE_BYTES } from '../document/persistence';
import type { VectorDocument, VectorObject } from '../document/model';

/** Efeitos › Desfoque › …: abre a janela do filtro (ou aplica direto em Desfoque, Desfoque maior e Média). */
export const openBlur = (kind: BlurKind) => window.dispatchEvent(new CustomEvent('vectorstudio:blur', { detail: kind }));
const DPI = 300;
export const readBlob = (blob: Blob) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error('Falha ao ler o bitmap.')); r.readAsDataURL(blob); });
/**
 * Como o Photoshop pede para rasterizar: vetores selecionados viram um bitmap (300 DPI) no mesmo lugar, com margem
 * transparente para o desfoque se espalhar. Devolve o documento novo e o bitmap.
 */
export async function rasterizeSelection(document: VectorDocument, ids: string[], spreadPx: number): Promise<{ objects: VectorObject[]; bitmap: VectorObject }> {
  const scene = exportScene(document, 'selection', ids), margin = Math.ceil(spreadPx) * 96 / DPI;
  scene.area = { x: scene.area.x - margin, y: scene.area.y - margin, width: scene.area.width + 2 * margin, height: scene.area.height + 2 * margin };
  const blob = await rasterize(scene, 'png', DPI, true, 1);
  if (blob.size > MAX_FILE_BYTES * 0.7) throw new Error('O bitmap passa do limite do projeto (10 MB). Converta em bitmap com menos DPI (Bitmaps › Converter em bitmap) e aplique o desfoque.');
  const src = await readBlob(blob), removed = new Set(clipContents(document.objects, ids)), top = Math.max(...document.objects.map((o, i) => removed.has(o.id) ? i : -1));
  const bitmap: VectorObject = { id: crypto.randomUUID(), type: 'image', name: 'Bitmap', x: scene.area.x, y: scene.area.y, width: scene.area.width, height: scene.area.height, fill: 'none', src };
  return { objects: document.objects.flatMap((o, i) => i === top ? [bitmap] : removed.has(o.id) ? [] : [o]), bitmap };
}
/** Campo de número com controle deslizante, como as janelas do Photoshop. */
export function Slider({ label, value, min, max, step = 1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return <label className="blur-slider"><span>{label}:</span><input type="number" min={min} max={max} step={step} value={value} aria-label={label} onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v))); }} /><small>{unit}</small>
    <input type="range" min={min} max={max} step={step} value={value} aria-label={`${label} (controle deslizante)`} onChange={e => onChange(Number(e.target.value))} /></label>;
}
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <fieldset className="blur-choice"><legend>{label}</legend>{options.map(([v, text]) => <label key={v}><input type="radio" name={label} checked={value === v} onChange={() => onChange(v)} />{text}</label>)}</fieldset>;
}
/** Desfoque radial: clique no quadro para escolher o centro (como no Photoshop). */
function CenterPicker({ params, set, method }: { params: BlurParams; set: (p: BlurParams) => void; method: 'spin' | 'zoom' }) {
  const cx = (params.centerX ?? 0.5) * 100, cy = (params.centerY ?? 0.5) * 100;
  return <div className="blur-center"><span>Centro do desfoque</span>
    <svg viewBox="0 0 100 100" role="slider" aria-label="Centro do desfoque" aria-valuetext={`${Math.round(cx)}%, ${Math.round(cy)}%`} tabIndex={0}
      onPointerDown={e => { const r = e.currentTarget.getBoundingClientRect(); set({ ...params, centerX: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), centerY: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) }); }}>
      <rect width="100" height="100" fill="var(--subtle)" />
      {method === 'zoom' ? Array.from({ length: 16 }, (_, i) => { const a = i * Math.PI / 8; return <line key={i} x1={cx} y1={cy} x2={cx + Math.cos(a) * 140} y2={cy + Math.sin(a) * 140} stroke="currentColor" strokeWidth="0.6" opacity=".55" />; })
        : [12, 24, 36, 48, 60, 72].map(r => <circle key={r} cx={cx} cy={cy} r={r} fill="none" stroke="currentColor" strokeWidth="0.6" opacity=".55" />)}
      <circle cx={cx} cy={cy} r="2.5" fill="var(--accent)" />
    </svg></div>;
}
export function BlurDialog() {
  const { document, selectedIds, dispatch, commitEdit, setMessage, setSelection } = useEditor();
  const ref = useRef<HTMLDialogElement>(null), preview = useRef<HTMLCanvasElement>(null);
  const [kind, setKind] = useState<BlurKind | null>(null), [params, setParams] = useState<BlurParams>({}), [show, setShow] = useState(true), [busy, setBusy] = useState(false), [base, setBase] = useState<{ pixels: Pixels; scale: number } | null>(null);
  const latest = useRef({ document, selectedIds }); latest.current = { document, selectedIds };
  const image = document.objects.find(o => o.type === 'image' && selectedIds.includes(o.id) && o.src);
  const vectors = !image && selectedIds.length > 0;
  /** Aplica o filtro: no bitmap selecionado ou, se forem vetores, depois de convertê-los em bitmap. */
  async function apply(k: BlurKind, p: BlurParams) {
    const { document: doc, selectedIds: ids } = latest.current, target = doc.objects.find(o => o.type === 'image' && ids.includes(o.id) && o.src);
    if (!target && !ids.length) { setMessage('Selecione um bitmap ou objetos para desfocar.'); return false; }
    finishEditing(); setBusy(true);
    try {
      let objects = doc.objects, bitmap = target, note = '';
      if (!bitmap) { const r = await rasterizeSelection(doc, ids, blurSpread(k, p)); objects = r.objects; bitmap = r.bitmap; note = ' Os vetores viraram bitmap (300 DPI), como no Photoshop.'; }
      const blurred = await runBlur(await pixelsOf(bitmap.src!), k, p), src = encode(blurred, bitmap.src!.startsWith('data:image/jpeg'));
      commitEdit(); dispatch({ type: 'set-objects', objects: objects.map(o => o.id === bitmap!.id ? { ...bitmap!, src } : o) }); commitEdit();
      setSelection([bitmap.id]); setMessage(`${blurLabels[k]} aplicado.${note} Ctrl+Z desfaz.`);
      return true;
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Não foi possível aplicar o desfoque.'); return false; }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const open = (e: Event) => {
      const k = (e as CustomEvent<BlurKind>).detail;
      if (instantBlurs.includes(k)) { void apply(k, {}); return; }
      setKind(k); setParams({ ...blurDefaults[k] }); setShow(true);
    };
    window.addEventListener('vectorstudio:blur', open); return () => window.removeEventListener('vectorstudio:blur', open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { const d = ref.current; if (!d) return; if (kind && !d.open) d.showModal(); if (!kind && d.open) d.close(); }, [kind]);
  // Pré-visualização: o bitmap (ou os vetores rasterizados) reduzido a até 360 px; raios e distâncias na mesma escala.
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
      const out = show ? applyBlur({ ...base.pixels, data: new Uint8ClampedArray(base.pixels.data) }, kind, params, base.scale) : base.pixels;
      canvas.width = out.width; canvas.height = out.height; canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [base, kind, params, show]);
  const close = () => setKind(null), set = (patch: BlurParams) => setParams(p => ({ ...p, ...patch })), p = params;
  const shapes = Object.entries(blurShapes) as [BlurShape, string][];
  return <dialog ref={ref} className="workspace-settings blur-dialog" aria-label={kind ? blurLabels[kind] : 'Desfoque'} onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}>
    {kind && <form onSubmit={e => { e.preventDefault(); void apply(kind, params).then(ok => { if (ok) close(); }); }}>
      <header className="blur-header"><h2>{blurLabels[kind]}</h2><button type="button" className="dock-close" aria-label={`Fechar ${blurLabels[kind]}`} onClick={close}><X size={14} /></button></header>
      <div className="blur-body">
        <div className="blur-preview-box">{base ? <canvas ref={preview} className="blur-preview" aria-label="Pré-visualização do desfoque" /> : <p className="muted">{image || vectors ? 'Preparando a pré-visualização…' : 'Selecione um bitmap ou objetos.'}</p>}</div>
        <div className="blur-controls">
          <div className="blur-buttons"><button type="submit" className="primary" disabled={busy || (!image && !vectors)}>{busy ? 'Aplicando…' : 'OK'}</button><button type="button" onClick={close}>Cancelar</button>
            <label className="settings-check"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />Visualizar</label></div>
          {vectors && <p className="dialog-warning">Os objetos selecionados serão convertidos em bitmap (300 DPI) para receber o desfoque, como o Photoshop faz ao rasterizar.</p>}
          {kind === 'box' && <Slider label="Raio" value={p.radius ?? 10} min={1} max={2000} unit="pixels" onChange={v => set({ radius: v })} />}
          {kind === 'gaussian' && <Slider label="Raio" value={p.radius ?? 5} min={0.1} max={1000} step={0.1} unit="pixels" onChange={v => set({ radius: v })} />}
          {kind === 'motion' && <><Slider label="Ângulo" value={p.angle ?? 0} min={-360} max={360} unit="°" onChange={v => set({ angle: v })} /><Slider label="Distância" value={p.distance ?? 10} min={1} max={2000} unit="pixels" onChange={v => set({ distance: v })} /></>}
          {kind === 'surface' && <><Slider label="Raio" value={p.radius ?? 5} min={1} max={100} unit="pixels" onChange={v => set({ radius: v })} /><Slider label="Limiar" value={p.threshold ?? 15} min={2} max={255} unit="níveis" onChange={v => set({ threshold: v })} /></>}
          {kind === 'smart' && <><Slider label="Raio" value={p.radius ?? 3} min={0.1} max={100} step={0.1} onChange={v => set({ radius: v })} /><Slider label="Limiar" value={p.threshold ?? 25} min={0.1} max={100} step={0.1} onChange={v => set({ threshold: v })} />
            <label className="blur-select">Qualidade:<select value={p.quality ?? 'low'} onChange={e => set({ quality: e.target.value as BlurParams['quality'] })}><option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option></select></label>
            <label className="blur-select">Modo:<select value={p.mode ?? 'normal'} onChange={e => set({ mode: e.target.value as BlurParams['mode'] })}><option value="normal">Normal</option><option value="edges">Somente arestas</option><option value="overlay">Sobreposição de arestas</option></select></label></>}
          {kind === 'radial' && <><Slider label="Intensidade" value={p.amount ?? 10} min={1} max={100} onChange={v => set({ amount: v })} />
            <div className="blur-row"><div><Choice label="Método de desfoque" value={p.method ?? 'spin'} options={[['spin', 'Giratório'], ['zoom', 'Zoom']]} onChange={v => set({ method: v })} />
              <Choice label="Qualidade" value={p.radialQuality ?? 'good'} options={[['draft', 'Rascunho'], ['good', 'Bom'], ['best', 'Ótimo']]} onChange={v => set({ radialQuality: v })} /></div>
              <CenterPicker params={p} set={setParams} method={p.method ?? 'spin'} /></div></>}
          {kind === 'shape' && <><Slider label="Raio" value={p.radius ?? 15} min={5} max={1000} unit="pixels" onChange={v => set({ radius: v })} />
            <div className="blur-shapes" role="radiogroup" aria-label="Forma">{shapes.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={(p.shape ?? 'circle') === id} title={name} aria-label={name} className={(p.shape ?? 'circle') === id ? 'active' : ''} onClick={() => set({ shape: id })}><ShapeIcon shape={id} /></button>)}</div></>}
          {kind === 'lens' && <>
            <p className="muted">Mapa de profundidade: nenhum (desfoque igual na imagem toda).</p>
            <fieldset className="blur-group"><legend>Íris</legend>
              <label className="blur-select">Forma:<select value={p.irisSides ?? 6} onChange={e => set({ irisSides: Number(e.target.value) })}>{[['Triângulo', 3], ['Quadrado', 4], ['Pentágono', 5], ['Hexágono', 6], ['Heptágono', 7], ['Octógono', 8]].map(([n, s]) => <option key={s} value={s}>{n} ({s})</option>)}</select></label>
              <Slider label="Raio" value={p.radius ?? 15} min={0} max={100} onChange={v => set({ radius: v })} />
              <Slider label="Curvatura da lâmina" value={p.curvature ?? 0} min={0} max={100} onChange={v => set({ curvature: v })} />
              <Slider label="Rotação" value={p.rotation ?? 0} min={0} max={360} onChange={v => set({ rotation: v })} /></fieldset>
            <fieldset className="blur-group"><legend>Realces especulares</legend>
              <Slider label="Brilho" value={p.brightness ?? 0} min={0} max={100} onChange={v => set({ brightness: v })} />
              <Slider label="Limiar" value={p.specularThreshold ?? 255} min={0} max={255} onChange={v => set({ specularThreshold: v })} /></fieldset>
            <fieldset className="blur-group"><legend>Ruído</legend>
              <Slider label="Quantidade" value={p.noise ?? 0} min={0} max={100} onChange={v => set({ noise: v })} />
              <Choice label="Distribuição" value={p.noiseKind ?? 'uniform'} options={[['uniform', 'Uniforme'], ['gaussian', 'Gaussiana']]} onChange={v => set({ noiseKind: v })} />
              <label className="settings-check"><input type="checkbox" checked={!!p.monochrome} onChange={e => set({ monochrome: e.target.checked })} />Monocromático</label></fieldset></>}
        </div>
      </div>
    </form>}
  </dialog>;
}
function ShapeIcon({ shape }: { shape: BlurShape }) {
  const d: Record<BlurShape, string> = { circle: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z', square: 'M4 4h16v16H4Z', diamond: 'M12 2l10 10-10 10L2 12Z', triangle: 'M12 3l10 18H2Z', hexagon: 'M7 3h10l5 9-5 9H7l-5-9Z', star: 'M12 2l3 7h7l-5.5 4.5 2 7.5L12 16.5 5.5 21l2-7.5L2 9h7Z', heart: 'M12 21C5 15 2 12 2 8a5 5 0 0 1 10-1a5 5 0 0 1 10 1c0 4-3 7-10 13Z', ring: 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20Zm0 5a5 5 0 1 1 0 10a5 5 0 1 1 0-10Z', cross: 'M9 2h6v7h7v6h-7v7H9v-7H2V9h7Z' };
  return <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={d[shape]} fill="currentColor" fillRule="evenodd" /></svg>;
}
