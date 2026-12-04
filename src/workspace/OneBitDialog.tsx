import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import { finishEditing } from '../state/useProjectFiles';
import { resampleSize, type Pixels } from '../bitmap/bitmapEffects';
import { convertOneBit, effectiveDpi, halftoneLabels, oneBitDefaults, oneBitLabels, type HalftoneShape, type OneBitMethod, type OneBitParams } from '../bitmap/oneBit';
import { runOneBit } from '../bitmap/oneBitClient';
import { encode, loadImage } from './BitmapDialog';
import { Slider } from './BlurDialog';
import { matrixOf } from '../geometry/objectTransforms';
import type { VectorObject } from '../document/model';

/** Bitmaps › Modo › Preto e branco (1 bit): pontilhados para gravação a laser, com prévia antes e depois. */
export const openOneBit = () => window.dispatchEvent(new CustomEvent('vectorstudio:onebit'));
const SAMPLE = 180;
/** Tamanho em pixels em que a conversão acontece e a resolução correspondente (com ou sem reamostrar). */
function workSize(image: VectorObject, natural: { width: number; height: number }, resample: boolean, dpi: number) {
  const m = matrixOf(image), scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1, docW = image.width * scale, docH = image.height * scale;
  if (resample) return { ...resampleSize(docW, docH, dpi), dpi };
  return { ...natural, dpi: effectiveDpi(natural.width, docW) };
}
/** Pixels da imagem no tamanho de trabalho; `crop` limita a um recorte (amostra do centro em tamanho real). */
function draw(img: HTMLImageElement, size: { width: number; height: number }, crop?: number): Pixels {
  const w = crop ? Math.min(crop, size.width) : size.width, h = crop ? Math.min(crop, size.height) : size.height, kx = img.naturalWidth / size.width, ky = img.naturalHeight / size.height;
  const sx = (size.width - w) / 2 * kx, sy = (size.height - h) / 2 * ky;
  const canvas = window.document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const context = canvas.getContext('2d', { willReadFrequently: true })!; context.imageSmoothingQuality = 'high'; context.drawImage(img, sx, sy, w * kx, h * ky, 0, 0, w, h);
  return { data: context.getImageData(0, 0, w, h).data, width: w, height: h };
}
const paint = (canvas: HTMLCanvasElement | null, p: Pixels) => { if (!canvas) return; canvas.width = p.width; canvas.height = p.height; canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), 0, 0); };
export function OneBitDialog() {
  const { document, selectedIds, dispatch, commitEdit, setMessage } = useEditor();
  const ref = useRef<HTMLDialogElement>(null), before = useRef<HTMLCanvasElement>(null), after = useRef<HTMLCanvasElement>(null);
  const [open, setOpen] = useState(false), [params, setParams] = useState<OneBitParams>({ ...oneBitDefaults }), [resample, setResample] = useState(false), [dpi, setDpi] = useState(300), [busy, setBusy] = useState(false);
  const [img, setImg] = useState<HTMLImageElement | null>(null), [sample, setSample] = useState<{ pixels: Pixels; dpi: number; width: number; height: number } | null>(null);
  const image = document.objects.find(o => o.type === 'image' && selectedIds.includes(o.id) && o.src);
  useEffect(() => { const show = () => setOpen(true); window.addEventListener('vectorstudio:onebit', show); return () => window.removeEventListener('vectorstudio:onebit', show); }, []);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  useEffect(() => { setImg(null); if (!open || !image?.src) return; let cancelled = false; loadImage(image.src).then(i => { if (!cancelled) setImg(i); }, () => setImg(null)); return () => { cancelled = true; }; }, [open, image?.src]);
  // Amostra do centro em tamanho real (1 pixel do bitmap = 1 pixel da tela): o pontilhado só se vê assim.
  useEffect(() => {
    if (!img || !image) { setSample(null); return; }
    const size = workSize(image, { width: img.naturalWidth, height: img.naturalHeight }, resample, dpi);
    setSample({ pixels: draw(img, size, SAMPLE), ...size });
  }, [img, image, resample, dpi]);
  useEffect(() => { if (sample) paint(before.current, sample.pixels); }, [sample]);
  useEffect(() => {
    if (!sample) return;
    const timer = window.setTimeout(() => paint(after.current, convertOneBit(sample.pixels, { ...params, dpi: sample.dpi })), 40);
    return () => window.clearTimeout(timer);
  }, [sample, params]);
  const close = () => setOpen(false), set = (patch: Partial<OneBitParams>) => setParams(p => ({ ...p, ...patch })), p = { ...oneBitDefaults, ...params };
  async function apply() {
    if (!image?.src || !img || !sample) return;
    finishEditing(); setBusy(true);
    try {
      const target = image, size = { width: sample.width, height: sample.height };
      if (size.width * size.height > 64_000_000) throw new Error('Imagem grande demais para converter. Use uma resolução menor.');
      const out = await runOneBit(draw(img, size), { ...params, dpi: sample.dpi }), src = encode(out, false, true);
      commitEdit(); dispatch({ type: 'set-objects', objects: document.objects.map(o => o.id === target.id ? { ...o, src } : o) }); commitEdit();
      setMessage(`Preto e branco (1 bit), ${oneBitLabels[p.method]}: ${size.width} × ${size.height} px (${Math.round(sample.dpi)} DPI). Ctrl+Z desfaz.`); close();
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Não foi possível converter o bitmap.'); }
    finally { setBusy(false); }
  }
  const title = 'Preto e branco (1 bit)';
  return <dialog ref={ref} className="workspace-settings blur-dialog onebit-dialog" aria-label={title} onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}>
    {open && <form onSubmit={e => { e.preventDefault(); void apply(); }}>
      <header className="blur-header"><h2>{title}</h2><button type="button" className="dock-close" aria-label={`Fechar ${title}`} onClick={close}><X size={14} /></button></header>
      <div className="blur-body">
        <div className="onebit-previews">{sample ? <>
          <figure><canvas ref={before} aria-label="Antes: amostra do centro do bitmap" /><figcaption>Antes</figcaption></figure>
          <figure><canvas ref={after} aria-label="Depois: amostra convertida em 1 bit" /><figcaption>Depois</figcaption></figure>
          <p className="muted">Amostra do centro em tamanho real ({sample.width} × {sample.height} px, {Math.round(sample.dpi)} DPI).</p></>
          : <p className="muted">{image ? 'Preparando a pré-visualização…' : 'Selecione um bitmap (imagem importada ou convertida).'}</p>}</div>
        <div className="blur-controls">
          <div className="blur-buttons"><button type="submit" className="primary" disabled={busy || !sample}>{busy ? 'Convertendo…' : 'OK'}</button><button type="button" onClick={close}>Cancelar</button>
            <button type="button" title="Voltar aos valores padrão" onClick={() => setParams({ ...oneBitDefaults })}>Redefinir</button></div>
          <label className="blur-select">Método de conversão:<select value={p.method} onChange={e => set({ method: e.target.value as OneBitMethod })}>{(Object.keys(oneBitLabels) as OneBitMethod[]).map(m => <option key={m} value={m}>{oneBitLabels[m]}</option>)}</select></label>
          <Slider label="Intensidade" value={p.intensity} min={0} max={100} onChange={v => set({ intensity: v })} />
          {p.method === 'lineArt' && <Slider label="Limiar" value={p.threshold} min={1} max={255} onChange={v => set({ threshold: v })} />}
          {p.method === 'halftone' && <fieldset className="blur-group"><legend>Meio-tom</legend>
            <label className="blur-select">Tipo de ponto:<select value={p.shape} onChange={e => set({ shape: e.target.value as HalftoneShape })}>{(Object.keys(halftoneLabels) as HalftoneShape[]).map(s => <option key={s} value={s}>{halftoneLabels[s]}</option>)}</select></label>
            <Slider label="Ângulo" value={p.angle} min={0} max={180} unit="°" onChange={v => set({ angle: v })} />
            <Slider label="Lineatura" value={p.lpi} min={5} max={300} unit="linhas por polegada" onChange={v => set({ lpi: v })} /></fieldset>}
          <fieldset className="blur-group"><legend>Resolução</legend>
            <label className="settings-check"><input type="checkbox" checked={resample} onChange={e => setResample(e.target.checked)} />Reamostrar para a resolução da máquina antes de converter</label>
            {resample && <label className="blur-select">Resolução da máquina:<select value={dpi} onChange={e => setDpi(Number(e.target.value))}>{[200, 254, 300, 333, 400, 500, 600, 1000].map(v => <option key={v} value={v}>{v} DPI</option>)}</select></label>}
            <p className="muted">O tamanho no documento não muda. Para laser, use a mesma resolução configurada na máquina.</p></fieldset>
        </div>
      </div>
    </form>}
  </dialog>;
}
