import { useEffect, useRef, useState } from 'react';
import { ChevronsUp, ChevronUp, ChevronDown, ChevronsDown, Layers2, MousePointer2, SquareDot, Eye, EyeOff, Trash2, Lock, LockOpen, FolderPlus, CopyPlus } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import { finishEditing } from '../state/useProjectFiles';
import { LayersPanel } from './LayersPanel';
import { useMaskCommands } from './useMaskBrush';
import type { VectorObject } from '../document/model';
import { isBlocked } from '../document/layers';
import { moveInStack } from '../document/objectOrder';
import { blendModes, isBlendMode, setTransparency, type BlendMode } from '../document/transparency';
import { clipContents, duplicateObjects, identity } from '../geometry/objectTransforms';
import { exportScene, toSvg } from '../io/exporters';
import { browserMeasure } from '../text/textMeasure';

/** Miniatura de cada camada (SVG do próprio objeto), guardada enquanto o objeto não muda. */
const thumbs = new WeakMap<VectorObject, string>();
function thumbnail(o: VectorObject, objects: VectorObject[]): string {
  if (o.type === 'image' && o.src) return o.src;
  const cached = thumbs.get(o); if (cached) return cached;
  let url = '';
  try {
    const ids = new Set(clipContents(objects, [o.id])), scene = exportScene({ version: 1, id: 'thumb', name: '', artboard: { width: 1, height: 1 }, objects: objects.filter(x => ids.has(x.id)).map(x => x.hidden ? { ...x, hidden: undefined } : x) }, 'selection', [o.id]);
    // Contornos com 1,5 px na miniatura (senão somem ao reduzir a forma para 34 px).
    const svg = toSvg(scene, browserMeasure).replace(/(<svg[^>]*>)/, '$1<style>*{vector-effect:non-scaling-stroke}[stroke]:not([stroke="none"]){stroke-width:1.5px}</style>');
    url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  } catch { /* objeto sem área: fica sem miniatura */ }
  thumbs.set(o, url);
  return url;
}
/** Lista virtual: com muitas camadas, só as linhas visíveis (e uma folga) vão para a página. */
const ROW = 40, OVERSCAN = 12, VIRTUAL_FROM = 200;
/** Parte visível da lista (em px a partir do topo dela): recortada pela janela e pelos painéis com rolagem. */
function visibleSpan(el: HTMLElement): { from: number; to: number } {
  const r = el.getBoundingClientRect(); let top = 0, bottom = window.innerHeight;
  for (let p = el.parentElement; p; p = p.parentElement) { const overflow = getComputedStyle(p).overflowY; if (overflow === 'auto' || overflow === 'scroll' || overflow === 'hidden') { const pr = p.getBoundingClientRect(); top = Math.max(top, pr.top); bottom = Math.min(bottom, pr.bottom); } }
  return { from: top - r.top, to: bottom - r.top };
}
/** Nome mostrado: textos mostram o conteúdo até serem renomeados (como no Photoshop). */
const layerName = (o: VectorObject) => o.type === 'text' && (!o.name || o.name === 'Texto') ? (o.text || 'Texto vazio') : o.name;

/**
 * Janela Camadas (como o painel Camadas do Photoshop): cada objeto é uma camada com miniatura. Clique escolhe;
 * Ctrl+clique (ou Alt+clique) soma/tira; Shift+clique escolhe o intervalo; arrastar muda a ordem; duplo clique no
 * nome renomeia; o olho oculta (Alt+clique no olho mostra só aquela camada). No topo: modo de mesclagem, opacidade
 * e bloqueio; embaixo: agrupar, máscara, duplicar e excluir.
 */
export function ObjectsPanel() {
  const { document, selectedIds, chooseObject, objectCommand, setTool, setSelection, dispatch, commitEdit, setMessage, removeSelected } = useEditor(), masks = useMaskCommands();
  const chosen = new Set(selectedIds), selected = document.objects.filter(o => chosen.has(o.id));
  const anchor = useRef<string | null>(null), [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null), dragging = useRef<string[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const rows = [...document.objects].reverse(), frames = new Set(document.objects.map(o => o.clipParent));
  const list = useRef<HTMLDivElement>(null), [range, setRange] = useState({ start: 0, end: 60 }), [, redraw] = useState(0);
  const virtual = rows.length > VIRTUAL_FROM, start = virtual ? Math.min(range.start, rows.length) : 0, end = virtual ? Math.min(range.end, rows.length) : rows.length;
  useEffect(() => {
    if (!virtual) return;
    let frame = 0;
    const measure = () => { frame = 0; const el = list.current; if (!el) return; const { from, to } = visibleSpan(el);
      const first = Math.max(0, Math.floor(from / ROW) - OVERSCAN), last = to <= from ? first : Math.ceil(to / ROW) + OVERSCAN;
      setRange(r => r.start === first && r.end === last ? r : { start: first, end: last }); };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    window.addEventListener('scroll', schedule, true); window.addEventListener('resize', schedule);
    const observer = new ResizeObserver(schedule); if (list.current) observer.observe(list.current.parentElement ?? list.current);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', schedule, true); window.removeEventListener('resize', schedule); observer.disconnect(); };
  }, [virtual, rows.length]);
  // Miniaturas: as que faltam são geradas aos poucos (até ~10 ms por vez), as demais em tempo ocioso.
  const pendingThumbs: VectorObject[] = [], thumbStart = performance.now(), objects = document.objects;
  const thumbOf = (o: VectorObject) => { if (o.type === 'image' && o.src) return o.src; const cached = thumbs.get(o); if (cached !== undefined) return cached; if (performance.now() - thumbStart < 10) return thumbnail(o, objects); pendingThumbs.push(o); return ''; };
  useEffect(() => {
    if (!pendingThumbs.length) return;
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 50)), cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const id = idle(() => { const t = performance.now(); for (const o of pendingThumbs) { if (performance.now() - t > 10) break; thumbnail(o, objects); } redraw(n => n + 1); });
    return () => cancel(id);
  });
  const change = (objects: VectorObject[], message?: string) => { finishEditing(); commitEdit(); dispatch({ type: 'set-objects', objects }); commitEdit(); if (message) setMessage(message); };
  function click(o: VectorObject, event: React.MouseEvent) {
    finishEditing();
    const toggle = event.ctrlKey || event.metaKey || event.altKey;
    if (event.shiftKey && anchor.current && rows.some(r => r.id === anchor.current)) {
      const a = rows.findIndex(r => r.id === anchor.current), b = rows.findIndex(r => r.id === o.id), [from, to] = a < b ? [a, b] : [b, a];
      const range = rows.slice(from, to + 1).filter(r => !isBlocked(document, r)).map(r => r.id);
      setSelection(toggle ? [...new Set([...selectedIds, ...range])] : range);
      return;
    }
    anchor.current = o.id;
    chooseObject(o.id, toggle);
  }
  const setHidden = (ids: string[], hidden: boolean) => {
    change(document.objects.map(o => ids.includes(o.id) ? (hidden ? { ...o, hidden: true } : (({ hidden: _h, ...rest }) => rest)(o)) : o));
    if (hidden) setSelection(selectedIds.filter(id => !ids.includes(id)));
  };
  /** Alt+clique no olho (Photoshop): mostra só esta camada; repetir mostra todas de novo. */
  function solo(o: VectorObject) {
    const others = document.objects.filter(x => x.id !== o.id && !x.clipParent);
    const alone = !o.hidden && others.every(x => x.hidden);
    change(document.objects.map(x => x.id === o.id || x.clipParent ? (({ hidden: _h, ...rest }) => rest)(x) : alone ? (({ hidden: _h, ...rest }) => rest)(x) : { ...x, hidden: true }), alone ? 'Todas as camadas visíveis.' : `Só "${layerName(o)}" visível (Alt+clique no olho de novo mostra todas).`);
  }
  function dropOn(target: VectorObject) {
    const ids = dragging.current, d = drop; setDrop(null); dragging.current = [];
    if (!ids.length || !d) return;
    const next = moveInStack(document.objects, ids, target.id, d.after);
    if (next === document.objects) return;
    change(next, `${ids.length} camada(s) movida(s). Ctrl+Z desfaz.`);
  }
  /** Duplicar camada (Photoshop): a cópia fica logo acima da original, no mesmo lugar, com " copiar" no nome. */
  function duplicate() {
    const ids = clipContents(document.objects, selectedIds); if (!ids.length) return;
    const result = duplicateObjects(document.objects, ids, undefined, identity());
    if (result.objects === document.objects) return;
    const originals = document.objects.filter(o => ids.includes(o.id)), copies = new Map(result.ids.map((id, i) => [originals[i].id, result.objects.find(o => o.id === id)!]));
    const objects: VectorObject[] = [];
    for (const o of document.objects) { objects.push(o); const copy = copies.get(o.id); if (copy) objects.push(copy.clipParent ? copy : { ...copy, name: `${layerName(o)} copiar` }); }
    change(objects, `${copies.size} camada(s) duplicada(s). Ctrl+Z desfaz.`);
    setSelection(result.ids.filter(id => !result.objects.find(o => o.id === id)!.clipParent || !result.ids.includes(result.objects.find(o => o.id === id)!.clipParent!)));
  }
  const rename = (o: VectorObject, name: string) => { setRenaming(null); const clean = name.trim().slice(0, 256); if (clean && clean !== layerName(o)) change(document.objects.map(x => x.id === o.id ? { ...x, name: clean } : x)); };
  const first = selected[0], opacity = Math.round((first?.opacity ?? 1) * 100), blend: BlendMode = first?.blendMode ?? 'normal', lockedAll = selected.length > 0 && selected.every(o => o.locked);
  const setOpacity = (value: number) => { if (!selected.length || !Number.isFinite(value)) return; change(setTransparency(document.objects, selectedIds, { opacity: Math.max(0, Math.min(100, value)) / 100 })); };
  return <aside className="properties objects-panel layers-ps">
    <div className="panel-title"><Layers2 size={16} /><h2>Camadas</h2></div>
    <div className="layers-top">
      <select aria-label="Modo de mesclagem da camada" title="Modo de mesclagem" disabled={!selected.length} value={blend} onChange={e => { if (isBlendMode(e.target.value)) change(setTransparency(document.objects, selectedIds, { blendMode: e.target.value })); }}>{(Object.keys(blendModes) as BlendMode[]).map(m => <option key={m} value={m}>{blendModes[m].label}</option>)}</select>
      <label title="Opacidade da camada">Opacidade:<input type="number" min={0} max={100} disabled={!selected.length} aria-label="Opacidade da camada (%)" key={`${first?.id}-${opacity}`} defaultValue={opacity} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); e.stopPropagation(); }} onBlur={e => { const v = Number(e.target.value); if (v !== opacity) setOpacity(v); }} />%</label>
    </div>
    <div className="layers-locks"><span>Bloq.:</span>
      <button type="button" aria-pressed={lockedAll} disabled={!selected.length} aria-label={lockedAll ? 'Desbloquear camada' : 'Bloquear tudo'} title={lockedAll ? 'Desbloquear camada' : 'Bloquear tudo (não seleciona nem move)'} onClick={() => change(document.objects.map(o => selectedIds.includes(o.id) ? (lockedAll ? (({ locked: _l, ...rest }) => rest)(o) : { ...o, locked: true }) : o), lockedAll ? 'Camada desbloqueada.' : 'Camada bloqueada: clique no cadeado da linha para desbloquear.')}>{lockedAll ? <Lock size={14} /> : <LockOpen size={14} />}</button>
      <span className="layer-order">{([['front', ChevronsUp, 'Para frente da página (Ctrl+Home)'], ['forward', ChevronUp, 'Avançar um (Ctrl+PgUp)'], ['backward', ChevronDown, 'Recuar um (Ctrl+PgDn)'], ['back', ChevronsDown, 'Para trás da página (Ctrl+End)']] as const).map(([command, Icon, label]) => <button key={command} aria-label={label} title={label} disabled={!selectedIds.length} onClick={() => { finishEditing(); objectCommand(command); }}><Icon size={14} /></button>)}</span>
      <span className="count" title="Camadas na página">{document.objects.length}</span>
    </div>
    <section className="layers-section">
      <div ref={list} className="layer-list" onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}>{document.objects.length === 0 ? <div className="empty-layers"><MousePointer2 size={24} strokeWidth={1.3} /><p>Seu espaço para criar</p><span>Escolha uma ferramenta e desenhe na prancheta.</span></div> : <>{start > 0 && <div aria-hidden="true" style={{ height: start * ROW }} />}{rows.slice(start, end).map(o => {
        const marker = drop?.id === o.id ? (drop.after ? 'drop-above' : 'drop-below') : '', name = layerName(o), thumb = thumbOf(o);
        const prefix = (o.clipParent ? '↳ ' : '') + (frames.has(o.id) ? '◫ ' : '') + (o.groupPath?.length ? '▣ ' : '');
        return <div key={o.id} className={`layer object-row ${chosen.has(o.id) ? 'selected' : ''} ${o.hidden ? 'is-hidden' : ''} ${o.clipParent ? 'is-clipped' : ''} ${marker}`}
          draggable={renaming !== o.id} onDragStart={e => { dragging.current = selectedIds.includes(o.id) ? selectedIds : [o.id]; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', name); }}
          onDragOver={e => { if (!dragging.current.length) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setDrop({ id: o.id, after: e.clientY < r.top + r.height / 2 }); }}
          onDrop={e => { e.preventDefault(); dropOn(o); }} onDragEnd={() => { setDrop(null); dragging.current = []; }}>
          <button className="object-eye" title={o.hidden ? 'Mostrar camada' : 'Ocultar camada · Alt+clique: mostrar só esta'} aria-label={o.hidden ? `Mostrar ${name}` : `Ocultar ${name}`} aria-pressed={!o.hidden} onClick={e => { if (e.altKey) solo(o); else setHidden([o.id], !o.hidden); }}>{o.hidden ? <EyeOff size={13} /> : <Eye size={13} />}</button>
          <span className="layer-thumb" aria-hidden="true">{thumb && <img src={thumb} alt="" draggable={false} />}</span>
          {renaming === o.id
            ? <input className="layer-name-input" aria-label="Nome da camada" autoFocus defaultValue={name} maxLength={256} onBlur={e => rename(o, e.currentTarget.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null); }} />
            : <button className="object-name" title="Clique: escolher · Ctrl ou Alt+clique: somar/tirar · Shift+clique: intervalo · Duplo clique: renomear · Arraste para mudar a ordem" onClick={event => click(o, event)} onDoubleClick={() => { finishEditing(); setRenaming(o.id); }}><span>{prefix}{name}</span></button>}
          {o.mask && <span className="mask-controls">
            <button className={`mask-thumb ${o.mask.disabled ? 'is-disabled' : ''}`} title={o.mask.disabled ? 'Máscara desativada · clique para editar' : 'Máscara de camada · clique para pintar (pincel de máscara)'} aria-label={`Editar máscara de ${name}`} onClick={() => { finishEditing(); setSelection([o.id]); setTool('maskBrush'); }}><img src={o.mask.src} alt="" style={o.mask.background === 'black' ? { background: '#000' } : undefined} /></button>
            <button title={o.mask.disabled ? 'Ativar máscara' : 'Desativar máscara (a pintura fica guardada)'} aria-label={o.mask.disabled ? 'Ativar máscara' : 'Desativar máscara'} aria-pressed={!o.mask.disabled} onClick={() => masks.toggle([o.id])}>{o.mask.disabled ? <EyeOff size={13} /> : <Eye size={13} />}</button>
            <button title="Excluir máscara" aria-label={`Excluir máscara de ${name}`} onClick={() => masks.remove([o.id])}><Trash2 size={13} /></button>
          </span>}
          {o.locked && <button className="layer-lock" title="Camada bloqueada · clique para desbloquear" aria-label={`Desbloquear ${name}`} onClick={() => change(document.objects.map(x => x.id === o.id ? (({ locked: _l, ...rest }) => rest)(x) : x), 'Camada desbloqueada.')}><Lock size={12} /></button>}
        </div>;
      })}{end < rows.length && <div aria-hidden="true" style={{ height: (rows.length - end) * ROW }} />}</>}</div>
    </section>
    <footer className="layers-footer">
      <button type="button" aria-label="Agrupar camadas (Ctrl+G)" title="Agrupar camadas (Ctrl+G)" disabled={selected.length < 2} onClick={() => { finishEditing(); objectCommand('group'); }}><FolderPlus size={15} /></button>
      <button type="button" aria-label="Adicionar máscara de camada" title="Adicionar máscara de camada" disabled={!selected.some(o => !o.mask)} onClick={() => masks.add('white')}><SquareDot size={15} /></button>
      <button type="button" aria-label="Duplicar camada" title="Duplicar camada (no mesmo lugar, logo acima)" disabled={!selected.length} onClick={duplicate}><CopyPlus size={15} /></button>
      <button type="button" aria-label="Excluir camada" title="Excluir camada (Delete)" disabled={!selected.length} onClick={() => { finishEditing(); removeSelected(); }}><Trash2 size={15} /></button>
    </footer>
    <details className="document-levels"><summary>Níveis do documento (camadas do CorelDRAW)</summary><LayersPanel /></details>
  </aside>;
}
