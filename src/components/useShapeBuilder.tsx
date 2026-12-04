import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useEditor } from '../state/EditorContext';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { isBlocked } from '../document/layers';
import type { Guideline, VectorObject } from '../document/model';
import { commandsToSvg, type Point } from '../geometry/pathGeometry';
import type { ShapeBuildMode, ShapeRegion } from '../geometry/shapeBuilder';
import { closeShapeBuilder, requestShapeBuild, requestShapeRegions } from '../geometry/shapeBuilderClient';

/** Opções da barra de propriedades (Adicionar/Excluir, guias) e situação do cálculo. */
type Options = { mode: ShapeBuildMode; guides: boolean; status: string; busy: boolean };
let options: Options = { mode: 'add', guides: false, status: '', busy: false };
const listeners = new Set<() => void>();
const store = { get: () => options, set: (next: Partial<Options>) => { options = { ...options, ...next }; listeners.forEach(l => l()); }, subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; } };
export function ShapeBuilderControls() {
  const { setTool } = useEditor(), o = useSyncExternalStore(store.subscribe, store.get);
  return <span className="tool-options">
    <span className="segmented" role="group" aria-label="Modo do Construtor de formas">
      <button type="button" aria-pressed={o.mode === 'add'} title="Arrastar por cima das partes solda todas num objeto novo; clicar transforma uma parte em objeto" onClick={() => store.set({ mode: 'add' })}>Adicionar</button>
      <button type="button" aria-pressed={o.mode === 'delete'} title="Arrastar ou clicar remove as partes das formas (o mesmo que Alt+arrastar)" onClick={() => store.set({ mode: 'delete' })}>Excluir</button>
    </span>
    <label title="As linhas-guia visíveis também dividem as partes"><input type="checkbox" checked={o.guides} onChange={e => store.set({ guides: e.target.checked })} /> Guias dividem</label>
    <span className="context-page" role="status" aria-live="polite" aria-busy={o.busy}>{o.status}</span>
    <button type="button" title="Sai do Construtor de formas (Esc)" onClick={() => setTool('select')}>Sair</button>
  </span>;
}
type Prepared = { index: number; region: ShapeRegion; d: string; path: Path2D | null };
type Ready = { key: string; objects: VectorObject[]; ids: string[]; guides: Guideline[]; regions: Prepared[] };
type Drag = { pointerId: number; last: Point; picked: number[]; alt: boolean };
/**
 * Construtor de formas (TraceDraw): com formas sobrepostas selecionadas, mostra cada parte em que elas se cortam.
 * Passar o mouse destaca a parte; arrastar solda as partes cruzadas num objeto novo; Alt+arrastar (ou modo Excluir)
 * remove as partes; clicar transforma uma parte em objeto. As partes são calculadas no worker e ficam guardadas até
 * a seleção ou o documento mudarem. Cada arraste é um passo do Desfazer.
 */
export function useShapeBuilder() {
  const { tool, setTool, document, selectedIds, viewport, dispatch, commitEdit, setSelection, setMessage } = useEditor(), { layout } = useWorkspace();
  const active = tool === 'shapeBuilder', opts = useSyncExternalStore(store.subscribe, store.get);
  const [ready, setReady] = useState<Ready | null>(null), [hover, setHover] = useState<number | null>(null), [picked, setPicked] = useState<number[]>([]), [alt, setAlt] = useState(false);
  const drag = useRef<Drag | null>(null), version = useRef(0), applying = useRef(false), latest = useRef(document.objects);
  useEffect(() => { latest.current = document.objects; }, [document.objects]);
  const guides = useMemo(() => opts.guides && layout.guides ? document.guides ?? [] : [], [opts.guides, layout.guides, document.guides]);
  const ids = useMemo(() => selectedIds.filter(id => { const o = document.objects.find(x => x.id === id); return !!o && !isBlocked(document, o); }), [selectedIds, document]);
  const idsKey = ids.join(',');
  // Partes recalculadas só quando a seleção, o documento ou as guias mudam; o aviso de ocupado só aparece se demorar.
  useEffect(() => {
    if (!active) return;
    const v = ++version.current; setReady(null); setHover(null);
    if (!ids.length) { store.set({ busy: false, status: 'Selecione formas sobrepostas (e linhas que as atravessem) antes de usar a ferramenta.' }); return; }
    const key = `construtor-${v}`, objects = document.objects;
    const slow = window.setTimeout(() => { if (v === version.current) store.set({ busy: true, status: 'Calculando partes…' }); }, 150);
    requestShapeRegions(objects, ids, { key, guides }).then(result => {
      if (v !== version.current) return;
      const regions = result.regions.map((region, index) => { const d = commandsToSvg(region.commands); let path: Path2D | null = null; try { path = new Path2D(d); } catch { path = null; } return { index, region, d, path }; });
      setReady({ key, objects, ids, guides, regions });
      store.set({ busy: false, status: `${regions.length} parte(s) · arraste para soldar · Alt+arrastar remove · clique: parte vira objeto` });
    }, (error: Error) => { if (v !== version.current) return; store.set({ busy: false, status: error.message }); })
      .finally(() => window.clearTimeout(slow));
    return () => window.clearTimeout(slow);
  }, [active, document.objects, idsKey, guides]);
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Alt') { setAlt(e.type === 'keydown'); return; }
      if (e.type !== 'keydown' || e.key !== 'Escape' || (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable="true"]'))) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (drag.current) { drag.current = null; setPicked([]); return; }
      setTool('select');
    };
    window.addEventListener('keydown', key, true); window.addEventListener('keyup', key, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('keyup', key, true); version.current++; drag.current = null; setReady(null); setPicked([]); setHover(null); store.set({ busy: false, status: '' }); closeShapeBuilder(); };
  }, [active]);
  const context = useMemo(() => { try { return window.document.createElement('canvas').getContext('2d'); } catch { return null; } }, []);
  function hit(p: Point): number | null {
    if (!ready || !context) return null;
    for (const r of ready.regions) {
      const b = r.region.box;
      if (!r.path || p.x < b.x || p.y < b.y || p.x > b.x + b.width || p.y > b.y + b.height) continue;
      if (context.isPointInPath(r.path, p.x, p.y, 'evenodd')) return r.index;
    }
    return null;
  }
  /** Partes cruzadas entre dois pontos do arraste (amostras a cada 2 px da tela, para não pular partes finas). */
  function cross(from: Point, to: Point, list: number[]) {
    const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * viewport.zoom / 2)));
    for (let k = 1; k <= n; k++) { const i = hit({ x: from.x + (to.x - from.x) * k / n, y: from.y + (to.y - from.y) * k / n }); if (i !== null && !list.includes(i)) list.push(i); }
  }
  function down(p: Point, pointerId: number, altKey: boolean) {
    if (applying.current) return false;
    if (!ready) { setMessage(store.get().status || 'Aguarde: calculando as partes…'); return false; }
    const i = hit(p);
    drag.current = { pointerId, last: p, picked: i === null ? [] : [i], alt: altKey }; setPicked(drag.current.picked); setAlt(altKey); setHover(null);
    return true;
  }
  function move(p: Point, pointerId: number, altKey: boolean) {
    if (altKey !== alt) setAlt(altKey);
    const d = drag.current;
    if (d) { if (d.pointerId !== pointerId) return; const before = d.picked.length; cross(d.last, p, d.picked); d.last = p; if (altKey) d.alt = true; if (d.picked.length !== before) setPicked([...d.picked]); return; }
    const i = hit(p); if (i !== hover) setHover(i);
  }
  /** Solta o arraste; `pointerId` -1 cancela (pointercancel). */
  function up(pointerId: number, altKey: boolean) {
    const d = drag.current; if (!d || (pointerId !== -1 && d.pointerId !== pointerId)) return;
    drag.current = null; setPicked([]);
    if (pointerId === -1 || !d.picked.length || !ready) return;
    void apply(ready, d.picked, d.alt || altKey || store.get().mode === 'delete' ? 'delete' : 'add');
  }
  async function apply(r: Ready, list: number[], mode: ShapeBuildMode) {
    applying.current = true; store.set({ busy: true, status: mode === 'delete' ? 'Removendo partes…' : 'Soldando partes…' });
    try {
      const result = await requestShapeBuild(r.objects, r.ids, list, mode, { key: r.key, guides: r.guides });
      if (latest.current !== r.objects) { setMessage('O documento mudou durante o cálculo. Nada foi alterado; tente de novo.'); store.set({ busy: false }); return; }
      commitEdit(); dispatch({ type: 'set-objects', objects: result.objects }); commitEdit();
      // Continua com as formas que sobraram (e o objeto novo) selecionadas, para seguir montando.
      const alive = new Set(result.objects.map(o => o.id));
      setSelection([...r.ids.filter(id => alive.has(id)), ...(result.resultIds ?? []).filter(id => !r.ids.includes(id))]);
      setMessage(mode === 'delete' ? `Construtor de formas: ${list.length} parte(s) removida(s). Ctrl+Z desfaz.` : `Construtor de formas: ${list.length > 1 ? `${list.length} partes soldadas num objeto` : 'parte virou objeto'}. Ctrl+Z desfaz.`);
    } catch (error) { const message = error instanceof Error ? error.message : 'Não foi possível montar a forma.'; setMessage(message); store.set({ busy: false, status: message }); }
    finally { applying.current = false; }
  }
  const z = viewport.zoom, pattern = `construtor-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const edges = useMemo(() => ready?.regions.map(r => r.d).join(' ') ?? '', [ready]);
  const color = alt || opts.mode === 'delete' ? '#e8465e' : '#1f6fd1', shown = picked.length ? picked : hover !== null ? [hover] : [];
  const element = active && ready ? <g pointerEvents="none" className="shape-builder-overlay" aria-hidden="true">
    <defs><pattern id={pattern} patternUnits="userSpaceOnUse" width={7 / z} height={7 / z} patternTransform="rotate(45)"><rect width={7 / z} height={7 / z} fill={color} fillOpacity={0.14} /><line x1={0} y1={0} x2={0} y2={7 / z} stroke={color} strokeWidth={1.6 / z} strokeOpacity={0.8} /></pattern></defs>
    <path d={edges} fill="none" stroke="#1f6fd1" strokeOpacity={0.5} strokeWidth={0.8 / z} strokeDasharray={`${3 / z} ${2 / z}`} />
    {shown.map(i => ready.regions[i] && <path key={i} d={ready.regions[i].d} fill={`url(#${pattern})`} fillRule="evenodd" stroke={color} strokeWidth={1.5 / z} />)}
  </g> : null;
  return { active, down, move, up, leave: () => setHover(null), isDragging: () => !!drag.current, element };
}
