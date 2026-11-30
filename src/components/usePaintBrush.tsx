import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, ChevronDown } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import type { VectorObject } from '../document/model';
import type { Point } from '../geometry/pathGeometry';
import { inverse, matrixOf, objectCorners, transformPoint } from '../geometry/objectTransforms';
import { isBlocked } from '../document/layers';
import { loadImage } from '../bitmap/layerMask';
import { brushFalloff } from '../bitmap/brushFalloff';
import { LevelSlider } from './LevelSlider';

/**
 * Pincel (Photoshop): pinta num bitmap. Sem bitmap selecionado, a primeira pincelada cria uma "Camada de pintura"
 * transparente do tamanho da página. Funciona como o Photoshop:
 *  - Tamanho, Dureza, Espaçamento, Ângulo e Arredondamento da ponta; Opacidade (teto da pincelada inteira) e Fluxo
 *    (acúmulo a cada carimbo); Suavização (o traço segue o mouse com atraso e alisa); Modo de mesclagem.
 *  - Caneta com pressão: tamanho e/ou opacidade.
 *  - Teclas: [ ] tamanho · Shift+[ ] dureza · 1–0 opacidade · Shift+1–0 fluxo · X troca cor · D preto/branco.
 *  - Alt+clique pega a cor (conta-gotas) · Shift+clique liga ao último ponto com reta.
 *  - Botão direito: seletor de pincel · Alt + botão direito arrastando: ← → tamanho, ↑ ↓ dureza.
 * A pincelada é desenhada num bitmap à parte e só junta com a imagem na hora de soltar (Opacidade e Modo valem pelo
 * traço inteiro, como no Photoshop); a visualização é instantânea (canvas sobre o desenho) e cada pincelada é um passo
 * do Desfazer.
 */
export type PaintMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity' | 'erase';
export const paintModeLabels: Record<PaintMode, string> = {
  normal: 'Normal', multiply: 'Multiplicar', screen: 'Tela', overlay: 'Sobrepor', darken: 'Escurecer', lighten: 'Clarear', 'color-dodge': 'Subexposição de cor', 'color-burn': 'Superexposição de cor',
  'hard-light': 'Luz direta', 'soft-light': 'Luz suave', difference: 'Diferença', exclusion: 'Exclusão', hue: 'Matiz', saturation: 'Saturação', color: 'Cor', luminosity: 'Luminosidade', erase: 'Apagar (borracha)',
};
export interface PaintOptions { size: number; hardness: number; opacity: number; flow: number; spacing: number; smoothing: number; angle: number; roundness: number; mode: PaintMode; color: string; background: string; pressureSize: boolean; pressureOpacity: boolean }
let options: PaintOptions = { size: 30, hardness: 0, opacity: 100, flow: 100, spacing: 25, smoothing: 10, angle: 0, roundness: 100, mode: 'normal', color: '#000000', background: '#ffffff', pressureSize: true, pressureOpacity: false };
const listeners = new Set<() => void>();
export const paintStore = {
  get: () => options,
  set: (patch: Partial<PaintOptions>) => { options = { ...options, ...patch }; listeners.forEach(l => l()); },
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};
const usePaint = () => useSyncExternalStore(paintStore.subscribe, paintStore.get);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Cor "#rgb" ou "#rrggbb" → "r,g,b". Outro formato vira preto. */
export function rgbText(color: string): string {
  let h = /^#[0-9a-f]{3}$/i.test(color) ? '#' + [...color.slice(1)].map(c => c + c).join('') : color;
  if (!/^#[0-9a-f]{6}/i.test(h)) h = '#000000';
  return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(',');
}
const toHex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);

// Cursor e ajuste ao vivo (fora do estado do Canvas, para não redesenhar o documento a cada movimento).
let hoverPoint: Point | null = null;
const hoverListeners = new Set<() => void>();
const setHover = (p: Point | null) => { if (p === hoverPoint) return; hoverPoint = p; hoverListeners.forEach(l => l()); };
const subscribeHover = (l: () => void) => { hoverListeners.add(l); return () => { hoverListeners.delete(l); }; };
let altHeld = false;
const setAlt = (v: boolean) => { if (altHeld === v) return; altHeld = v; hoverListeners.forEach(l => l()); };
type Resize = { pointerId: number; x: number; y: number; size: number; hardness: number; zoom: number };
let resizing: Resize | null = null;
const setResizing = (r: Resize | null) => { resizing = r; hoverListeners.forEach(l => l()); };
let picker: { x: number; y: number } | null = null;
const pickerListeners = new Set<() => void>();
export const paintPicker = { open: (x: number, y: number) => { picker = { x, y }; pickerListeners.forEach(l => l()); }, close: () => { if (!picker) return; picker = null; pickerListeners.forEach(l => l()); } };
const subscribePicker = (l: () => void) => { pickerListeners.add(l); return () => { pickerListeners.delete(l); }; };
// Visualização ao vivo: canvas por cima do objeto enquanto se pinta.
type Live = { object: VectorObject; canvas: HTMLCanvasElement } | null;
let live: Live = null;
const liveListeners = new Set<() => void>();
const setLive = (l: Live) => { live = l; liveListeners.forEach(f => f()); };
const subscribeLive = (l: () => void) => { liveListeners.add(l); return () => { liveListeners.delete(l); }; };

/** Ponta do pincel: círculo (ou elipse girada) com borda suave; desenhada uma vez por combinação de ajustes. */
let tipCache: { key: string; canvas: HTMLCanvasElement } | null = null;
export function brushTip(r: number, hardness: number, roundness: number, angle: number, color: string, doc: Document = window.document) {
  const key = `${r.toFixed(2)}|${hardness}|${roundness}|${angle}|${color}`;
  if (doc === window.document && tipCache?.key === key) return tipCache.canvas;
  const size = Math.max(2, Math.ceil(r * 2) + 2), c = size / 2, canvas = doc.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d')!, h = Math.min(0.99, hardness / 100), g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  for (let i = 0; i <= 16; i++) g.addColorStop(i / 16, `rgba(${color},${brushFalloff(i / 16, h)})`);
  ctx.translate(c, c); ctx.rotate(angle * Math.PI / 180); ctx.scale(1, clamp(roundness, 1, 100) / 100);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  if (doc === window.document) tipCache = { key, canvas };
  return canvas;
}

/** Ponto do documento → pixel do bitmap (tamanho natural). */
function toPixel(o: VectorObject, size: { width: number; height: number }, p: Point): Point {
  const l = transformPoint(inverse(matrixOf(o)), p);
  return { x: (l.x - o.x) / o.width * size.width, y: (l.y - o.y) / o.height * size.height };
}
type P = Point & { pr: number };
type Rect = { x0: number; y0: number; x1: number; y1: number };
type Stroke = {
  pointerId: number; id: string; object: VectorObject; base: HTMLCanvasElement | null; layer: HTMLCanvasElement | null; liveCanvas: HTMLCanvasElement | null;
  /** Camada de pintura sem transformação: cresce quando o traço chega na borda e é recortada no fim. */
  growable: boolean; ended: boolean; cancelled?: boolean; endPointer: Point | null;
  queue: { p: Point; pr: number }[]; mouse: { p: Point; pr: number } | null; sm: Point | null; smPr: number; raw: P | null; mid: P | null; last: P | null; remain: number; frame: number | null; dirty: Rect | null;
  mime: string; erase: boolean; hidden: Element[]; straightFrom: Point | null;
};
const lastEnd = new Map<string, Point>();
export const PAINT_LAYER = 'Camada de pintura';
const MAX_SIDE = 8192;
const isPaintLayer = (o: VectorObject) => o.type === 'image' && o.name === PAINT_LAYER;
const untransformed = (o: VectorObject) => matrixOf(o).every((v, i) => Math.abs(v - (i === 0 || i === 3 ? 1 : 0)) < 1e-9);
// Bitmaps já abertos no pincel: a pincelada seguinte não precisa decodificar o PNG de novo (evita o atraso que perdia traços curtos).
const canvasCache = new Map<string, { src: string; canvas: HTMLCanvasElement }>();
const remember = (id: string, src: string, canvas: HTMLCanvasElement) => { canvasCache.delete(id); canvasCache.set(id, { src, canvas }); while (canvasCache.size > 3) canvasCache.delete(canvasCache.keys().next().value!); };
let blankSrc: string | null = null;
const blankImage = () => blankSrc ??= (() => { const c = window.document.createElement('canvas'); c.width = 1; c.height = 1; return c.toDataURL('image/png'); })();
/** Menor retângulo (em pixels) que contém tudo o que não é transparente; null se o bitmap está vazio. */
function contentBounds(c: HTMLCanvasElement): Rect | null {
  const W = c.width, H = c.height, ctx = c.getContext('2d', { willReadFrequently: true })!, band = Math.max(1, Math.floor(2_000_000 / W));
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let top = 0; top < H; top += band) {
    const h = Math.min(band, H - top), px = new Uint32Array(ctx.getImageData(0, top, W, h).data.buffer);
    for (let y = 0; y < h; y++) for (let x = 0, i = y * W; x < W; x++, i++) if ((px[i] >>> 24) !== 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (top + y < y0) y0 = top + y; if (top + y > y1) y1 = top + y; }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}
const imageElements = (id: string) => [...window.document.querySelectorAll(`.canvas-viewport [data-object-id="${CSS.escape(id)}"] image`)].filter(e => !e.closest('mask'));

export function usePaintBrush() {
  const { tool, document, selectedIds, setSelection, dispatch, beginEdit, commitEdit, setMessage, viewport, fill } = useEditor();
  const active = tool === 'brush';
  const stroke = useRef<Stroke | null>(null);
  const latest = useRef(document.objects); latest.current = document.objects;
  const prevFill = useRef(fill);
  // Escolher uma cor na paleta enquanto o pincel está ativo muda a cor do pincel (como a cor de frente do Photoshop).
  useEffect(() => {
    if (prevFill.current !== fill && isHex(fill) && active) paintStore.set({ color: fill });
    prevFill.current = fill;
  }, [fill, active]);
  useEffect(() => {
    if (!active) { setHover(null); setAlt(false); return; }
    // Alt: o pincel vira conta-gotas (cursor de conta-gotas enquanto a tecla está apertada). Evita o Alt focar o menu.
    const altKey = (e: KeyboardEvent) => { if (e.key !== 'Alt') return; setAlt(e.type === 'keydown'); e.preventDefault(); };
    const altOff = () => setAlt(false);
    window.addEventListener('keydown', altKey, true); window.addEventListener('keyup', altKey, true); window.addEventListener('blur', altOff);
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable="true"]'))) return;
      const o = paintStore.get();
      const digit = /^Digit(\d)$/.exec(e.code);
      if (e.key === '[' || e.key === '{') { if (e.shiftKey) paintStore.set({ hardness: Math.max(0, o.hardness - 25) }); else paintStore.set({ size: Math.max(1, Math.round(o.size / 1.25)) }); }
      else if (e.key === ']' || e.key === '}') { if (e.shiftKey) paintStore.set({ hardness: Math.min(100, o.hardness + 25) }); else paintStore.set({ size: Math.min(2000, Math.round(o.size * 1.25)) }); }
      else if (digit) { const v = digit[1] === '0' ? 100 : Number(digit[1]) * 10; if (e.shiftKey) paintStore.set({ flow: v }); else paintStore.set({ opacity: v }); }
      else if (e.key === 'x' || e.key === 'X') paintStore.set({ color: o.background, background: o.color });
      else if (e.key === 'd' || e.key === 'D') paintStore.set({ color: '#000000', background: '#ffffff' });
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('keydown', altKey, true); window.removeEventListener('keyup', altKey, true); window.removeEventListener('blur', altOff); setAlt(false); };
  }, [active]);

  /** Pixels do bitmap por unidade do documento (o objeto pode estar escalado). */
  const pixelsPerUnit = (s: Stroke) => { const m = matrixOf(s.object), scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; return s.base!.width / s.object.width / scale; };
  const radius = (s: Stroke) => Math.max(0.5, paintStore.get().size / 2 * pixelsPerUnit(s));
  function dab(s: Stroke, x: number, y: number, pr: number) {
    const o = paintStore.get(), r = radius(s), ctx = s.layer!.getContext('2d')!, k = o.pressureSize ? Math.max(0.05, pr) : 1;
    const tip = brushTip(r, o.hardness, o.roundness, o.angle, s.erase ? '0,0,0' : rgbText(o.color)), w = tip.width * k;
    ctx.globalAlpha = o.flow / 100 * (o.pressureOpacity ? Math.max(0.02, pr) : 1);
    ctx.drawImage(tip, x - w / 2, y - w / 2, w, w); ctx.globalAlpha = 1;
    const pad = Math.ceil(w / 2) + 2, d = s.dirty ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    s.dirty = { x0: Math.min(d.x0, Math.floor(x - pad)), y0: Math.min(d.y0, Math.floor(y - pad)), x1: Math.max(d.x1, Math.ceil(x + pad)), y1: Math.max(d.y1, Math.ceil(y + pad)) };
  }
  const step = (s: Stroke, pr: number) => Math.max(0.5, paintStore.get().spacing / 100 * radius(s) * 2 * (paintStore.get().pressureSize ? Math.max(0.05, pr) : 1));
  /** Carimbos espaçados de a até b, continuando o espaçamento anterior. */
  function along(s: Stroke, pts: P[]) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.y - a.y);
      let d = s.remain;
      while (d <= len) { const t = len ? d / len : 0, pr = a.pr + (b.pr - a.pr) * t; dab(s, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, pr); d += step(s, pr); }
      s.remain = d - len;
    }
  }
  /** Traço alisado: curva quadrática entre pontos médios (como o alisamento do Photoshop). */
  function addPoint(s: Stroke, p: P) {
    if (!s.raw) { dab(s, p.x, p.y, p.pr); s.raw = p; s.mid = p; s.remain = step(s, p.pr); return; }
    if (Math.hypot(p.x - s.raw.x, p.y - s.raw.y) < 0.25) return;
    const mid = { x: (s.raw.x + p.x) / 2, y: (s.raw.y + p.y) / 2, pr: (s.raw.pr + p.pr) / 2 }, from = s.mid!, c = s.raw;
    const n = Math.max(2, Math.ceil((Math.hypot(c.x - from.x, c.y - from.y) + Math.hypot(mid.x - c.x, mid.y - c.y)) / 2)), pts: P[] = [];
    for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; pts.push({ x: u * u * from.x + 2 * u * t * c.x + t * t * mid.x, y: u * u * from.y + 2 * u * t * c.y + t * t * mid.y, pr: u * u * from.pr + 2 * u * t * c.pr + t * t * mid.pr }); }
    along(s, pts); s.raw = p; s.mid = mid;
  }
  /** Suavização: o ponto de pintura segue o mouse com atraso (0% = cola no mouse). */
  function feed(s: Stroke, world: Point, pr: number) {
    const k = clamp(paintStore.get().smoothing, 0, 100) / 100 * 0.92;
    s.sm = s.sm ? { x: s.sm.x + (world.x - s.sm.x) * (1 - k), y: s.sm.y + (world.y - s.sm.y) * (1 - k) } : world; s.smPr = s.smPr + (pr - s.smPr) * (1 - k);
    let q = toPixel(s.object, s.base!, s.sm);
    if (s.growable && grow(s, q, radius(s) + 3)) q = toPixel(s.object, s.base!, s.sm);
    s.last = { ...q, pr: s.smPr }; addPoint(s, s.last);
  }
  /** Aumenta o bitmap da camada de pintura (para qualquer lado) quando o traço chega perto da borda. */
  function grow(s: Stroke, q: Point, pad: number): boolean {
    const W = s.base!.width, H = s.base!.height, side = (need: number, chunk: number) => need > 0 ? need + chunk : 0;
    const need = { l: Math.ceil(pad - q.x), t: Math.ceil(pad - q.y), r: Math.ceil(q.x + pad - W), b: Math.ceil(q.y + pad - H) };
    if (need.l <= 0 && need.t <= 0 && need.r <= 0 && need.b <= 0) return false;
    let chunk = 512, l = side(need.l, chunk), t = side(need.t, chunk), r = side(need.r, chunk), b = side(need.b, chunk);
    if (W + l + r > MAX_SIDE || H + t + b > MAX_SIDE) { chunk = 0; l = side(need.l, 0); t = side(need.t, 0); r = side(need.r, 0); b = side(need.b, 0); }
    if (W + l + r > MAX_SIDE || H + t + b > MAX_SIDE) return false;
    const NW = W + l + r, NH = H + t + b, copy = (c: HTMLCanvasElement) => { const n = window.document.createElement('canvas'); n.width = NW; n.height = NH; n.getContext('2d')!.drawImage(c, l, t); return n; };
    const o = s.object, dx = W / o.width, dy = H / o.height;
    s.base = copy(s.base!); s.layer = copy(s.layer!); s.liveCanvas = copy(s.liveCanvas!);
    s.object = { ...o, x: o.x - l / dx, y: o.y - t / dy, width: NW / dx, height: NH / dy };
    for (const pt of [s.raw, s.mid, s.last]) if (pt) { pt.x += l; pt.y += t; }
    if (s.dirty) s.dirty = { x0: s.dirty.x0 + l, y0: s.dirty.y0 + t, x1: s.dirty.x1 + l, y1: s.dirty.y1 + t };
    setLive({ object: s.object, canvas: s.liveCanvas }); return true;
  }
  function paintPoints(s: Stroke, pts: { p: Point; pr: number }[]) {
    if (!s.base) { s.queue.push(...pts); return; }
    for (const q of pts) { feed(s, q.p, q.pr); s.mouse = q; }
    schedule(s);
  }
  /** Junta o traço com o bitmap (Opacidade e Modo valem pelo traço inteiro). */
  function composeRegion(s: Stroke, ctx: CanvasRenderingContext2D, r: Rect | null) {
    const o = paintStore.get(), W = s.base!.width, H = s.base!.height;
    const x0 = r ? clamp(r.x0, 0, W) : 0, y0 = r ? clamp(r.y0, 0, H) : 0, x1 = r ? clamp(r.x1, 0, W) : W, y1 = r ? clamp(r.y1, 0, H) : H, w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return;
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.clearRect(x0, y0, w, h); ctx.drawImage(s.base!, x0, y0, w, h, x0, y0, w, h);
    ctx.globalAlpha = o.opacity / 100; ctx.globalCompositeOperation = s.erase ? 'destination-out' : o.mode === 'erase' || o.mode === 'normal' ? 'source-over' : o.mode;
    ctx.drawImage(s.layer!, x0, y0, w, h, x0, y0, w, h); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  function schedule(s: Stroke) {
    if (s.frame !== null) return;
    s.frame = window.requestAnimationFrame(() => {
      s.frame = null; if (stroke.current !== s || !s.liveCanvas) return;
      const d = s.dirty; s.dirty = null; composeRegion(s, s.liveCanvas.getContext('2d')!, d);
    });
  }
  /** Alt + clique: o pincel pega a cor visível sob o cursor (a Canvas calcula a cor, inclusive dentro de PowerClip). */
  function pick(color: Promise<string | null>, onPage: boolean) {
    paintPicker.close();
    void color.then(c => {
      const hex = c ?? (onPage ? '#ffffff' : null);
      if (hex) { paintStore.set({ color: hex }); setMessage(`Cor do pincel: ${hex.toUpperCase()}`); } else setMessage('Conta-gotas: nenhuma cor neste ponto.');
    });
  }
  /** Botão direito: com Alt, ajusta tamanho/dureza arrastando; sem Alt, abre o seletor de pincel. */
  function right(p: Point, pointerId: number, clientX: number, clientY: number, alt: boolean): boolean {
    if (!active || stroke.current) return false;
    if (!alt) { paintPicker.open(clientX, clientY); return false; }
    paintPicker.close(); setHover(p);
    const o = paintStore.get(); setResizing({ pointerId, x: clientX, y: clientY, size: o.size, hardness: o.hardness, zoom: viewport.zoom });
    return true;
  }
  function down(p: Point, pointerId: number, targetId: string | null, _alt: boolean, shift: boolean, pr: number): boolean {
    if (!active) return false;
    paintPicker.close();
    const target = document.objects.find(o => o.id === targetId);
    const selected = document.objects.filter(o => selectedIds.includes(o.id));
    // Pinta na camada de pintura selecionada (mesmo longe dela: ela cresce), na camada selecionada se o clique cair nela,
    // no bitmap sob o cursor, ou cria uma camada nova.
    const inside = (o: VectorObject) => { const l = transformPoint(inverse(matrixOf(o)), p); return l.x >= o.x && l.x <= o.x + o.width && l.y >= o.y && l.y <= o.y + o.height; };
    const sel = selected.length === 1 && selected[0].type === 'image' ? selected[0] : undefined;
    const chosen = sel && (inside(sel) || (isPaintLayer(sel) && untransformed(sel))) ? sel : target?.type === 'image' ? target : undefined;
    let object: VectorObject | undefined = chosen;
    if (object && isBlocked(document, object)) { setMessage('Esta camada está bloqueada ou oculta.'); return false; }
    beginEdit();
    let created = false, fresh: HTMLCanvasElement | null = null;
    if (!object) {
      // Camada de pintura nova: começa pequena em volta do clique e cresce conforme o traço avança (2× a resolução da tela).
      const half = 256, k = 2, c = window.document.createElement('canvas');
      c.width = c.height = half * 2 * k; fresh = c;
      object = { id: crypto.randomUUID(), type: 'image', name: PAINT_LAYER, x: p.x - half, y: p.y - half, width: half * 2, height: half * 2, fill: 'none', src: blankImage() };
      created = true;
      const added = object;
      dispatch({ type: 'set-objects', objects: [...document.objects, added] }); latest.current = [...latest.current, added];
    }
    setSelection([object.id]);
    const erase = paintStore.get().mode === 'erase', mime = erase || isPaintLayer(object) ? 'image/png' : object.src!.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png';
    const s: Stroke = { pointerId, id: object.id, object, base: null, layer: null, liveCanvas: null, growable: isPaintLayer(object) && untransformed(object), ended: false, endPointer: null, queue: [{ p, pr }], mouse: { p, pr }, sm: null, smPr: pr, raw: null, mid: null, last: null, remain: 0, frame: null, dirty: null, mime, erase, hidden: [], straightFrom: null };
    const from = lastEnd.get(object.id); if (shift && from && !created) s.straightFrom = from;
    stroke.current = s;
    const start = (base: HTMLCanvasElement) => {
      const layer = window.document.createElement('canvas'); layer.width = base.width; layer.height = base.height;
      const liveCanvas = window.document.createElement('canvas'); liveCanvas.width = base.width; liveCanvas.height = base.height; liveCanvas.getContext('2d')!.drawImage(base, 0, 0);
      s.base = base; s.layer = layer; s.liveCanvas = liveCanvas;
      s.hidden = imageElements(object!.id); s.hidden.forEach(e => (e as SVGElement).style.visibility = 'hidden');
      setLive({ object: s.object, canvas: liveCanvas });
      const queued = s.queue; s.queue = [];
      // Shift+clique: reta desde o fim da pincelada anterior até o clique.
      if (s.straightFrom) { const a = s.straightFrom; s.sm = a; feed(s, a, 1); const n = Math.max(1, Math.ceil(Math.hypot(queued[0].p.x - a.x, queued[0].p.y - a.y) / 2)); const saved = paintStore.get().smoothing; paintStore.set({ smoothing: 0 }); for (let i = 1; i <= n; i++) feed(s, { x: a.x + (queued[0].p.x - a.x) * i / n, y: a.y + (queued[0].p.y - a.y) * i / n }, 1); paintStore.set({ smoothing: saved }); schedule(s); }
      else paintPoints(s, queued);
      if (s.ended) finish(s);
    };
    const cached = canvasCache.get(object.id);
    if (fresh) start(fresh);
    else if (cached && cached.src === object.src) start(cached.canvas);
    else void loadImage(object.src!).then(img => {
      if (s.cancelled) return;
      const base = window.document.createElement('canvas'); base.width = img.naturalWidth; base.height = img.naturalHeight;
      base.getContext('2d')!.drawImage(img, 0, 0); start(base);
    }).catch(() => { setMessage('Não foi possível ler este bitmap.'); s.cancelled = true; if (stroke.current === s) stroke.current = null; commitEdit(); });
    return true;
  }
  /** `points`: pontos intermediários do mouse (eventos coalescidos); `pressures`: pressão de cada um (caneta; mouse = 1). */
  function move(p: Point, pointerId: number, points?: Point[], client?: { x: number; y: number }, pressures?: number[], pressure = 1) {
    if (!active) return;
    if (resizing) {
      if (resizing.pointerId === pointerId && client) paintStore.set({ size: clamp(Math.round(resizing.size + (client.x - resizing.x) * 2 / resizing.zoom), 1, 2000), hardness: clamp(Math.round(resizing.hardness + (client.y - resizing.y) / 2), 0, 100) });
      return;
    }
    setHover(p);
    const s = stroke.current; if (!s || s.pointerId !== pointerId) return;
    const list = points?.length ? points : [p];
    paintPoints(s, list.map((q, i) => ({ p: q, pr: pressures?.[i] ?? pressure })));
  }
  function up(pointerId: number) {
    if (resizing?.pointerId === pointerId) { setResizing(null); return; }
    const s = stroke.current; if (!s || s.pointerId !== pointerId) return;
    stroke.current = null;
    // Bitmap ainda sendo lido (traço muito rápido): termina assim que ele chegar, sem perder a pincelada.
    if (!s.base) { s.ended = true; return; }
    finish(s);
  }
  /** Fecha a pincelada: alcança o mouse, junta com o bitmap, recorta a camada de pintura e grava um passo do Desfazer. */
  function finish(s: Stroke) {
    if (stroke.current === s) stroke.current = null;
    if (s.sm && s.mouse) {
      // Alcança o mouse no fim do traço (a suavização deixa o pincel um pouco atrás).
      for (let i = 0; i < 60 && Math.hypot(s.sm.x - s.mouse.p.x, s.sm.y - s.mouse.p.y) > 0.3; i++) feed(s, s.mouse.p, s.mouse.pr);
      if (s.raw && s.mid) along(s, [s.mid, s.raw]);
    }
    if (s.frame !== null) { window.cancelAnimationFrame(s.frame); s.frame = null; }
    if (s.dirty) { composeRegion(s, s.liveCanvas!.getContext('2d')!, s.dirty); s.dirty = null; }
    const clean = () => { s.hidden.forEach(e => (e as SVGElement).style.visibility = ''); setLive(null); };
    if (s.sm) lastEnd.set(s.id, s.sm);
    // Resultado = o que já está no canvas ao vivo. Camada de pintura: recorta nos limites do que foi pintado.
    let out = s.liveCanvas!, object = s.object;
    if (s.growable) {
      const box = contentBounds(out);
      if (box && (box.x0 > 0 || box.y0 > 0 || box.x1 < out.width || box.y1 < out.height)) {
        const dx = out.width / object.width, dy = out.height / object.height, cut = window.document.createElement('canvas');
        cut.width = box.x1 - box.x0; cut.height = box.y1 - box.y0; cut.getContext('2d')!.drawImage(out, -box.x0, -box.y0);
        object = { ...object, x: object.x + box.x0 / dx, y: object.y + box.y0 / dy, width: cut.width / dx, height: cut.height / dy }; out = cut;
      }
    }
    const src = out.toDataURL(s.mime, 0.95);
    remember(s.id, src, out);
    imageElements(s.id).forEach(e => e.setAttribute('href', src));
    dispatch({ type: 'set-objects', objects: latest.current.map(o => o.id === s.id ? { ...o, src, x: object.x, y: object.y, width: object.width, height: object.height } : o) });
    const img = new Image(); img.src = src; const done = () => window.requestAnimationFrame(clean);
    void img.decode().then(done, done); window.setTimeout(clean, 1500);
    commitEdit();
  }
  const element = active ? <PaintCursor zoom={viewport.zoom} /> : null;
  return { active, down, pick, right, move, up, isDragging: () => !!stroke.current || !!resizing, element, leave: () => { if (!resizing) setHover(null); } };
}

/** Canvas ao vivo por cima do bitmap que está sendo pintado. */
function LiveLayer() {
  const l = useSyncExternalStore(subscribeLive, () => live);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => { const h = host.current; if (!h || !l) return; l.canvas.style.cssText = 'width:100%;height:100%;display:block'; h.replaceChildren(l.canvas); }, [l]);
  if (!l) return null;
  const o = l.object;
  return <g transform={`matrix(${matrixOf(o).join(' ')})`} pointerEvents="none"><foreignObject x={o.x} y={o.y} width={o.width} height={o.height}><div ref={host} style={{ width: '100%', height: '100%' }} /></foreignObject></g>;
}
function PaintCursor({ zoom: z }: { zoom: number }) {
  const o = usePaint(), hover = useSyncExternalStore(subscribeHover, () => hoverPoint), resize = useSyncExternalStore(subscribeHover, () => resizing);
  const open = useSyncExternalStore(subscribePicker, () => picker);
  const pickerView = open ? createPortal(<PaintPicker x={open.x} y={open.y} />, window.document.querySelector('.app') ?? window.document.body) : null;
  const alt = useSyncExternalStore(subscribeHover, () => altHeld);
  const r = o.size / 2, ry = r * o.roundness / 100;
  if (!hover) return <>{pickerView}<LiveLayer /></>;
  // Alt apertado: o pincel vira conta-gotas (clique pega a cor).
  if (alt && !resize) return <g pointerEvents="none">{pickerView}<LiveLayer />
    <g transform={`translate(${hover.x} ${hover.y}) scale(${1 / z})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <circle r={9} stroke="#fff" strokeWidth={4} /><circle r={9} stroke="#000" strokeWidth={1.5} /><circle r={1.5} fill="#000" />
      <path d="M7 7 L20 20" stroke="#fff" strokeWidth={5} /><path d="M7 7 L20 20" stroke="#000" strokeWidth={2.5} />
    </g>
  </g>;
  if (resize) return <g pointerEvents="none">{pickerView}<LiveLayer />
    <defs><radialGradient id="paint-brush-resize"><stop offset={`${Math.min(99, o.hardness)}%`} stopColor="#ff0000" stopOpacity={0.5} /><stop offset="100%" stopColor="#ff0000" stopOpacity={o.hardness >= 100 ? 0.5 : 0} /></radialGradient></defs>
    <circle cx={hover.x} cy={hover.y} r={r} fill="url(#paint-brush-resize)" stroke="#000" strokeOpacity={0.6} strokeWidth={1 / z} />
    <text x={hover.x + r + 8 / z} y={hover.y} fontSize={12 / z} fontFamily="Segoe UI, sans-serif" fill="#262935" stroke="#fff" strokeWidth={3 / z} paintOrder="stroke">{`Tamanho: ${Math.round(o.size)} px · Dureza: ${o.hardness}%`}</text>
  </g>;
  const tf = `rotate(${o.angle} ${hover.x} ${hover.y})`;
  return <g pointerEvents="none">{pickerView}<LiveLayer />
    <ellipse cx={hover.x} cy={hover.y} rx={r} ry={ry} transform={tf} fill="none" stroke="#fff" strokeWidth={3 / z} />
    <ellipse cx={hover.x} cy={hover.y} rx={r} ry={ry} transform={tf} fill="none" stroke="#000" strokeWidth={1 / z} />
    {o.hardness < 100 && <ellipse cx={hover.x} cy={hover.y} rx={r * o.hardness / 100} ry={ry * o.hardness / 100} transform={tf} fill="none" stroke="#000" strokeOpacity={0.35} strokeWidth={1 / z} strokeDasharray={`${3 / z} ${3 / z}`} />}
    <path d={`M${hover.x - 4 / z} ${hover.y}h${8 / z}M${hover.x} ${hover.y - 4 / z}v${8 / z}`} stroke="#000" strokeWidth={1 / z} />
  </g>;
}
/** Seletor de pincel: tamanho, dureza, espaçamento, ângulo e arredondamento, com prévia do traço. */
function PaintPicker({ x, y }: { x: number; y: number }) {
  const o = usePaint(), ref = useRef<HTMLDivElement>(null), view = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) paintPicker.close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); paintPicker.close(); } };
    const t = window.setTimeout(() => window.addEventListener('pointerdown', outside, true), 0);
    window.addEventListener('keydown', key, true);
    return () => { window.clearTimeout(t); window.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', key, true); };
  }, []);
  // Prévia: uma onda desenhada com a ponta atual (tamanho reduzido para caber).
  useEffect(() => {
    const c = view.current; if (!c) return; const ctx = c.getContext('2d')!; ctx.clearRect(0, 0, c.width, c.height);
    const k = Math.min(1, 20 / Math.max(1, o.size / 2)), r = Math.max(0.5, o.size / 2 * k), tip = brushTip(r, o.hardness, o.roundness, o.angle, rgbText(o.color)), gap = Math.max(0.5, o.spacing / 100 * r * 2);
    ctx.globalAlpha = o.flow / 100;
    for (let t = 0; t <= 1; t += gap / (c.width - 40)) ctx.drawImage(tip, 20 + t * (c.width - 40) - tip.width / 2, c.height / 2 + Math.sin(t * Math.PI * 2) * (c.height / 4) - tip.height / 2);
    ctx.globalAlpha = 1;
  }, [o.size, o.hardness, o.roundness, o.angle, o.spacing, o.flow, o.color]);
  const left = Math.max(4, Math.min(x, window.innerWidth - 284)), top = Math.max(4, Math.min(y, window.innerHeight - 380));
  const field = (label: string, key: 'size' | 'hardness' | 'spacing' | 'angle' | 'roundness', min: number, max: number, unit: string, sliderMax = max) => <>
    <label>{label}:<input type="number" aria-label={`${label} do pincel`} min={min} max={max} value={Math.round(o[key])} onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= min && v <= max) paintStore.set({ [key]: v } as Partial<PaintOptions>); }} /><span>{unit}</span></label>
    <LevelSlider aria-label={`${label} do pincel (controle deslizante)`} min={min} max={sliderMax} value={Math.min(sliderMax, o[key])} onChange={e => paintStore.set({ [key]: Number(e.target.value) } as Partial<PaintOptions>)} /></>;
  return <div ref={ref} className="brush-picker paint-picker" role="dialog" aria-label="Seletor de pincel" style={{ left, top }} onContextMenu={e => e.preventDefault()}>
    {field('Tamanho', 'size', 1, 2000, 'px', 500)}{field('Dureza', 'hardness', 0, 100, '%')}{field('Espaçamento', 'spacing', 1, 1000, '%', 200)}{field('Ângulo', 'angle', -180, 180, '°')}{field('Arredondamento', 'roundness', 1, 100, '%')}
    <canvas ref={view} className="paint-picker-preview" width={240} height={56} aria-label="Prévia da pincelada" />
    <small>No desenho: Alt + arrastar com o botão direito · ← → tamanho · ↑ ↓ dureza</small>
  </div>;
}

/** Barra de propriedades do Pincel. */
export function PaintBrushControls() {
  const o = usePaint(), { setFill } = useEditor();
  const pick = (key: 'color' | 'background') => (e: { target: { value: string } }) => { paintStore.set({ [key]: e.target.value } as Partial<PaintOptions>); if (key === 'color') setFill(e.target.value); };
  return <span className="tool-options mask-brush-options paint-brush-options">
    <span className="color-pair" role="group" aria-label="Cores do pincel">
      <label className="color-swatch" title="Cor do pincel (cor de frente) · Alt+clique no desenho pega uma cor"><span className="visually-hidden">Cor do pincel</span><input type="color" value={isHex(o.color) ? o.color : '#000000'} onChange={pick('color')} /></label>
      <button type="button" className="command-icon" title="Trocar as cores (X)" aria-label="Trocar as cores (X)" onClick={() => paintStore.set({ color: o.background, background: o.color })}><ArrowLeftRight size={14} /></button>
      <label className="color-swatch back" title="Cor de fundo (D volta ao preto e branco)"><span className="visually-hidden">Cor de fundo</span><input type="color" value={isHex(o.background) ? o.background : '#ffffff'} onChange={pick('background')} /></label>
    </span>
    <button type="button" className="brush-picker-button" aria-label={`Seletor de pincel: tamanho ${Math.round(o.size)} px, dureza ${o.hardness}%`} title="Seletor de pincel · no desenho: botão direito, ou Alt + arrastar com o botão direito" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); paintPicker.open(r.left, r.bottom + 4); }}>
      <span className="brush-picker-dot" style={{ background: `radial-gradient(circle, #000 ${Math.min(99, o.hardness)}%, transparent 100%)` }} /><span>{Math.round(o.size)}</span><ChevronDown size={12} />
    </button>
    <label title="Modo de mesclagem da pincelada">Modo<select aria-label="Modo do pincel" value={o.mode} onChange={e => paintStore.set({ mode: e.target.value as PaintMode })}>{(Object.keys(paintModeLabels) as PaintMode[]).map(m => <option key={m} value={m}>{paintModeLabels[m]}</option>)}</select></label>
    <label title="Opacidade: o máximo que a pincelada inteira cobre (teclas 1–0)">Opacidade<LevelSlider aria-label="Opacidade do pincel" min={1} value={o.opacity} onChange={e => paintStore.set({ opacity: Number(e.target.value) })} /><span>{o.opacity}%</span></label>
    <label title="Fluxo: quanto de tinta sai a cada carimbo; passar de novo por cima acumula (Shift + 1–0)">Fluxo<LevelSlider aria-label="Fluxo do pincel" min={1} value={o.flow} onChange={e => paintStore.set({ flow: Number(e.target.value) })} /><span>{o.flow}%</span></label>
    <label title="Suavização: o traço segue o mouse com atraso e fica mais liso">Suavização<LevelSlider aria-label="Suavização do pincel" value={o.smoothing} onChange={e => paintStore.set({ smoothing: Number(e.target.value) })} /><span>{o.smoothing}%</span></label>
    <label className="settings-check" title="Caneta: a pressão muda o tamanho do pincel"><input type="checkbox" checked={o.pressureSize} onChange={e => paintStore.set({ pressureSize: e.target.checked })} />Pressão: tamanho</label>
    <label className="settings-check" title="Caneta: a pressão muda a opacidade da tinta"><input type="checkbox" checked={o.pressureOpacity} onChange={e => paintStore.set({ pressureOpacity: e.target.checked })} />Pressão: opacidade</label>
  </span>;
}
