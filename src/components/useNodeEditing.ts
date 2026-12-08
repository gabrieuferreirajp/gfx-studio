import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../state/EditorContext';
import { addNodesAt, bendSegment, breakAtNodes, closeContours, closestSegmentParameter, convertNode, deleteSegment, extendToClose, nodeContour, elasticMove, filletCandidates, filletNeighbors, filletNodes, joinNodes, mirrorEdit, decodePath, encodePath, insertNode, moveHandle, moveNodes, nodeBoxMatrix, removeNodes, reverseDirection, segmentPoints, segmentToCurve, segmentToLine, segmentsToCurve, segmentsToLine, stepNode, transformNodes, type EditablePath, type PathGeometry } from '../geometry/nodeGeometry';
import type { Point } from '../geometry/pathGeometry';
import { inverse, matrixOf, multiply, transformPoint } from '../geometry/objectTransforms';
import type { MenuItem } from '../workspace/ContextMenu';
import { cropFromGeometry, imageAsPath, withCrop } from '../bitmap/imageCrop';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { nodeToolOptions, useNodeToolOptions } from './nodeToolOptions';
import type { NodeMode } from '../document/model';

type Box = { x: number; y: number; width: number; height: number };
type Drag = { pointerId: number; objectId: string; start: Point; path: EditablePath; last?: EditablePath; original: PathGeometry; changed: boolean; started: boolean }
  & ({ kind: 'nodes'; indexes: number[]; primary: number } | { kind: 'handle'; index: number; side: 'incoming' | 'outgoing' } | { kind: 'segment'; index: number; t: number } | { kind: 'fillet'; index: number; indexes: number[] }
  | { kind: 'box'; handle: number; mode: 'scale' | 'rotate'; indexes: number[]; box: Box; startWorld: Point });
/** Caixa (no documento) dos nós marcados, para as 8 alças de Esticar/escalar e Girar/inclinar nós. */
function worldNodeBox(path: EditablePath, indexes: number[], m: ReturnType<typeof matrixOf>): Box | null {
  const pts = indexes.flatMap(i => path.nodes[i] ? [transformPoint(m, path.nodes[i])] : []);
  if (pts.length < 2) return null;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
/** Ferramenta Forma (F10): nós, alças e segmentos, como no CorelDRAW. */
export function useNodeEditing() {
  const { tool, document, selectedId, select, selectedNodes, removeSelected, setSelectedNodes, dispatch, beginEdit, commitEdit, nodeMirror, viewport, setMessage } = useEditor(), { layout } = useWorkspace(), options = useNodeToolOptions();
  // Bitmap: os nós são os do contorno de recorte (CorelDRAW: Forma sobre a imagem ajusta o corte).
  const raw = document.objects.find(o => o.id === selectedId && (o.type === 'path' || o.type === 'image'));
  const image = raw?.type === 'image' ? raw : null;
  const object = image ? imageAsPath(image) : raw;
  const path = object ? decodePath(object) : { nodes: [], closed: false };
  const drag = useRef<Drag | null>(null);
  const marqueeRef = useRef<{ pointerId: number; start: Point; end: Point; additive: boolean } | null>(null);
  const [marquee, setMarquee] = useState<{ start: Point; end: Point } | null>(null);
  const toLocal = (p: Point) => object ? transformPoint(inverse(matrixOf(object)), p) : p;
  const geometryOf = () => ({ x: object!.x, y: object!.y, width: object!.width, height: object!.height, commands: object!.commands, pathSize: object!.pathSize, nodeModes: object!.nodeModes });
  function apply(next: EditablePath, selection: number[] = selectedNodes) {
    if (!object || next === path) return;
    const geometry = encodePath(next);
    if (geometry) { commitEdit(); write(object.id, geometry); commitEdit(); setSelectedNodes(selection.filter(i => i < next.nodes.length)); }
  }
  /** Delete na ferramenta Forma: contornos com menos de 2 nós somem; sem nós, a curva é excluída (CorelDRAW). */
  function remove(indexes: number[]) {
    if (!object || !indexes.length) return;
    const next = removeNodes(path, indexes);
    if (next.nodes.length) { apply(next, []); return; }
    if (image) { setMessage('O recorte do bitmap precisa de ao menos um contorno com 2 nós.'); return; }
    removeSelected(); setSelectedNodes([]); setMessage('Todos os nós excluídos: a curva foi removida. Ctrl+Z desfaz.');
  }
  function write(id: string, geometry: PathGeometry) {
    if (image && id === image.id) dispatch({ type: 'set-objects', objects: document.objects.map(o => o.id === id ? withCrop(o, cropFromGeometry(o, geometry)) : o) });
    else dispatch({ type: 'path-edit', id, geometry });
  }
  function finishMarquee() {
    const m = marqueeRef.current; if (!m) return; marqueeRef.current = null; setMarquee(null);
    if (!object) return;
    const x1 = Math.min(m.start.x, m.end.x), x2 = Math.max(m.start.x, m.end.x), y1 = Math.min(m.start.y, m.end.y), y2 = Math.max(m.start.y, m.end.y);
    if ((x2 - x1) * viewport.zoom < 3 && (y2 - y1) * viewport.zoom < 3) { if (!m.additive) setSelectedNodes([]); return; }
    const inside = path.nodes.flatMap((n, i) => { const p = transformPoint(matrixOf(object), n); return p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2 ? [i] : []; });
    setSelectedNodes(m.additive ? [...new Set([...selectedNodes, ...inside])] : inside);
  }
  function stop() { finishMarquee(); if (drag.current) { const d = drag.current; if (d.kind === 'fillet' && d.changed) setMessage('Canto arredondado. Ctrl+Z desfaz.'); if (d.kind === 'nodes' && d.changed) autoJoin(d.indexes, d.last ?? path); drag.current = null; commitEdit(); } }
  /**
   * CorelDRAW: soltar uma ponta solta em cima de outra ponta solta junta as duas num nó só — da mesma curva, ela
   * fecha e vira forma; de curvas diferentes do mesmo objeto, viram uma curva só. Faz parte do mesmo passo do Desfazer.
   */
  function autoJoin(indexes: number[], path: EditablePath) {
    if (!object || image || indexes.length !== 1) return;
    const a = indexes[0], isEnd = (i: number) => { const c = nodeContour(path, i); return !c.closed && c.end - c.start > 1 && (i === c.start || i === c.end - 1); };
    if (!path.nodes[a] || !isEnd(a)) return;
    const m = matrixOf(object), pa = transformPoint(m, path.nodes[a]), reach = 8 / viewport.zoom;
    let best = -1, bestDistance = reach;
    path.nodes.forEach((n, i) => { if (i === a || !isEnd(i)) return; const p = transformPoint(m, n), dist = Math.hypot(p.x - pa.x, p.y - pa.y); if (dist <= bestDistance) { best = i; bestDistance = dist; } });
    if (best < 0) return;
    const same = nodeContour(path, a).start === nodeContour(path, best).start, joined = joinNodes(path, a, best), geometry = joined && encodePath(joined);
    if (!joined || !geometry) return;
    write(object.id, geometry); setSelectedNodes([]);
    setMessage(same ? 'Pontas juntadas: a curva fechou e virou forma. Ctrl+Z desfaz.' : 'Pontas juntadas: as duas curvas viraram uma só. Ctrl+Z desfaz.');
  }
  useEffect(() => { stop(); }, [tool, selectedId]);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      // Ctrl+A na ferramenta Forma: marca todos os nós da curva.
      if (tool === 'nodes' && object && (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'a' && !(event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]'))) {
        event.preventDefault(); event.stopImmediatePropagation(); setSelectedNodes(path.nodes.map((_, i) => i)); setMessage(`${path.nodes.length} nós marcados · Delete apaga · arraste para mover juntos`); return;
      }
      const editable = event.target instanceof HTMLElement && !!event.target.closest('input, textarea, select, [contenteditable="true"]');
      const handled = () => { event.preventDefault(); event.stopImmediatePropagation(); };
      // Setas movem os nós marcados (Shift: superdeslocamento; Ctrl: microdeslocamento); um passo do Desfazer por toque.
      const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key];
      if (tool === 'nodes' && object && arrow && selectedNodes.length && !editable && !event.altKey && !event.metaKey) {
        handled(); stop();
        const step = event.shiftKey ? layout.superNudge : event.ctrlKey ? layout.microNudge : layout.nudge, o = toLocal({ x: 0, y: 0 }), d = toLocal({ x: arrow[0] * step, y: arrow[1] * step });
        apply(moveNodes(path, selectedNodes, { x: d.x - o.x, y: d.y - o.y })); return;
      }
      if (tool !== 'nodes' || event.ctrlKey || event.metaKey || event.altKey || editable) return;
      const key = event.key.toLowerCase();
      // Tab/Shift+Tab: nó seguinte/anterior; Home/End: primeiro/último (só com o foco no desenho, para não roubar o Tab dos botões).
      const onCanvas = !(event.target instanceof HTMLElement) || event.target === window.document.body || !!event.target.closest('.workspace');
      if (object && onCanvas && (event.key === 'Tab' || ((event.key === 'Home' || event.key === 'End') && !event.shiftKey))) {
        handled(); const i = stepNode(path, selectedNodes.at(-1) ?? null, event.key === 'Tab' ? (event.shiftKey ? 'previous' : 'next') : event.key === 'Home' ? 'first' : 'last');
        setSelectedNodes(i === null ? [] : [i]); return;
      }
      if (object && selectedNodes.length) {
        // C, S e Y: cúspide, suave e simétrico (com nós marcados, as letras não trocam de ferramenta).
        const modes: Record<string, NodeMode> = { c: 'corner', s: 'smooth', y: 'symmetric' }, names: Record<NodeMode, string> = { corner: 'de canto (cúspide)', smooth: 'suaves', symmetric: 'simétricos' };
        if (!event.shiftKey && modes[key]) { handled(); stop(); apply(selectedNodes.reduce((p, i) => convertNode(p, i, modes[key]), path)); setMessage(`Nós ${names[modes[key]]}. Ctrl+Z desfaz.`); return; }
        // + divide os trechos dos nós marcados; − apaga os nós marcados.
        if (event.key === '+' || event.key === '=') { handled(); stop(); const r = addNodesAt(path, selectedNodes); apply(r.path, r.selection); setMessage(`${r.selection.length - selectedNodes.length} nó(s) adicionado(s). Ctrl+Z desfaz.`); return; }
        if (event.key === '-') { handled(); stop(); remove(selectedNodes); return; }
        // Shift+L Para linha, Shift+U Para curva, Shift+B Quebrar, Shift+J Juntar (como no TraceDraw).
        if (event.shiftKey && ['l', 'u', 'b', 'j'].includes(key)) {
          handled(); stop();
          if (key === 'l') apply(segmentsToLine(path, selectedNodes));
          else if (key === 'u') apply(segmentsToCurve(path, selectedNodes));
          else if (key === 'b') apply(breakAtNodes(path, selectedNodes), []);
          else { const joined = selectedNodes.length === 2 ? joinNodes(path, selectedNodes[0], selectedNodes[1]) : null; if (joined) apply(joined, []); else setMessage('Juntar dois nós: marque exatamente duas pontas soltas da mesma curva.'); }
          return;
        }
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault(); event.stopImmediatePropagation(); stop();
        remove(selectedNodes);
      }
    }
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('blur', stop);
    window.addEventListener('vectorstudio:finish-gesture', stop);
    return () => { window.removeEventListener('keydown', keydown, true); window.removeEventListener('blur', stop); window.removeEventListener('vectorstudio:finish-gesture', stop); };
  });
  function down(target: Element, world: Point, pointerId: number, additive = false) {
    const point = toLocal(world);
    const boxHandle = target.closest('[data-node-box]');
    if (boxHandle && object) {
      // Uma das 8 alças em volta dos nós marcados (Esticar/escalar ou Girar/inclinar nós).
      const box = worldNodeBox(path, selectedNodes, matrixOf(object)), mode = nodeToolOptions.get().transform;
      if (box && mode !== 'none') { beginEdit(); drag.current = { pointerId, objectId: object.id, start: point, path, original: geometryOf(), changed: false, started: false, kind: 'box', handle: Number(boxHandle.getAttribute('data-node-box')), mode, indexes: selectedNodes, box, startWorld: world }; }
      return;
    }
    const fillet = target.closest('[data-fillet-index]');
    if (fillet && object) {
      // Ponto de arredondar canto: com vários nós marcados, arredonda todos os cantos marcados juntos.
      const index = Number(fillet.getAttribute('data-fillet-index'));
      const indexes = selectedNodes.includes(index) ? selectedNodes.filter(i => filletNeighbors(path, i)) : [index];
      beginEdit(); drag.current = { pointerId, objectId: object.id, start: point, path, original: geometryOf(), changed: false, started: false, kind: 'fillet', index, indexes };
      return;
    }
    const anchor = target.closest('[data-node-index]'), segment = target.closest('[data-segment-index]');
    if (anchor && object) {
      const index = Number(anchor.getAttribute('data-node-index')), side = anchor.getAttribute('data-handle');
      if (!path.nodes[index]) return;
      const base = { pointerId, objectId: object.id, start: point, path, original: geometryOf(), changed: false, started: false };
      if (side === 'incoming' || side === 'outgoing') { setSelectedNodes([index]); beginEdit(); drag.current = { ...base, kind: 'handle', index, side }; return; }
      // Shift ou Ctrl + clique marca/desmarca o nó, sem arrastar.
      if (additive) { setSelectedNodes(selectedNodes.includes(index) ? selectedNodes.filter(i => i !== index) : [...selectedNodes, index]); return; }
      const indexes = selectedNodes.includes(index) ? selectedNodes : [index];
      if (!selectedNodes.includes(index)) setSelectedNodes([index]);
      beginEdit(); drag.current = { ...base, kind: 'nodes', indexes, primary: index }; return;
    }
    if (segment && object && segment.closest('.node-overlay')?.getAttribute('data-object-id') === object.id) {
      // Arrastar o segmento curva o trecho entre os dois nós.
      const index = Number(segment.getAttribute('data-segment-index'));
      beginEdit(); drag.current = { pointerId, objectId: object.id, start: point, path, original: geometryOf(), changed: false, started: false, kind: 'segment', index, t: closestSegmentParameter(path, index, point) };
      return;
    }
    const id = target.closest('[data-object-id]')?.getAttribute('data-object-id');
    if (id && id !== selectedId && document.objects.some(o => o.id === id && (o.type === 'path' || o.type === 'image'))) { select(id); return; }
    // Arrastar no vazio ou por cima da própria curva abre a caixa de seleção de nós (como no CorelDRAW).
    if (object && (!id || id === selectedId || !document.objects.some(o => o.id === id && (o.type === 'path' || o.type === 'image')))) { marqueeRef.current = { pointerId, start: world, end: world, additive }; setMarquee({ start: world, end: world }); return; }
    if (!id) select(null);
  }
  function move(world: Point, pointerId: number, ctrl = false) {
    const m = marqueeRef.current;
    if (m && m.pointerId === pointerId) { m.end = world; setMarquee({ start: m.start, end: world }); return; }
    const g = drag.current;
    if (!g || g.pointerId !== pointerId) return;
    const point = toLocal(world), delta = { x: point.x - g.start.x, y: point.y - g.start.y };
    // Ctrl (CorelDRAW) ou Shift: o nó só anda na horizontal ou na vertical; ao soltar, a restrição continua valendo.
    if (ctrl && g.kind === 'nodes') { if (Math.abs(delta.x) >= Math.abs(delta.y)) delta.y = 0; else delta.x = 0; }
    if (!g.started) { if (Math.hypot(world.x - transformPoint(matrixOf(object!), g.start).x, world.y - transformPoint(matrixOf(object!), g.start).y) * viewport.zoom < 3) return; g.started = true; }
    let next: EditablePath;
    if (g.kind === 'handle') { const h = g.path.nodes[g.index][g.side]!; next = mirrorEdit(g.path, moveHandle(g.path, g.index, g.side, { x: h.x + delta.x, y: h.y + delta.y }), g.index, g.side, nodeMirror.h, nodeMirror.v); }
    else if (g.kind === 'segment') next = bendSegment(g.path, g.index, g.t, delta);
    else if (g.kind === 'fillet') {
      // Distância do canto ao longo do lado de saída (em unidades locais), limitada à metade do lado mais curto.
      const f = filletNeighbors(g.path, g.index)!, n = g.path.nodes[g.index];
      const along = (point.x - n.x) * f.u2.x + (point.y - n.y) * f.u2.y, d = Math.max(0, Math.min(f.max, along));
      next = d > 1e-6 ? filletNodes(g.path, g.indexes, d) : g.path;
      setMessage(`Arredondar canto${g.indexes.length > 1 ? ` (${g.indexes.length} cantos)` : ''}: arraste ao longo do lado · solte para aplicar`);
    }
    else if (g.kind === 'box') {
      // Esticar/escalar ou Girar/inclinar nós: a matriz vem do documento e é levada ao espaço do caminho.
      const m = matrixOf(object!), w = nodeBoxMatrix(g.box, g.handle, g.mode, g.startWorld, world, ctrl);
      next = transformNodes(g.path, g.indexes, multiply(inverse(m), multiply(w, m)));
    }
    else if (g.indexes.length > 1 && nodeToolOptions.get().elastic) next = elasticMove(g.path, g.indexes, g.primary, delta);
    else if (g.indexes.length > 1 && (nodeMirror.h || nodeMirror.v)) {
      // Refletir nós (CorelDRAW): o nó arrastado segue o mouse e os outros nós marcados se movem espelhados.
      const others = g.indexes.filter(i => i !== g.primary), mirrored = { x: nodeMirror.h ? -delta.x : delta.x, y: nodeMirror.v ? -delta.y : delta.y };
      next = moveNodes(moveNodes(g.path, [g.primary], delta), others, mirrored);
    }
    else { next = moveNodes(g.path, g.indexes, delta); if (g.indexes.length === 1) next = mirrorEdit(g.path, next, g.primary, null, nodeMirror.h, nodeMirror.v); }
    g.last = next;
    const geometry = next === g.path ? g.original : encodePath(next);
    if (geometry) { write(g.objectId, geometry); g.changed = true; }
    if (g.kind === 'fillet') setSelectedNodes([]);
  }
  /** Duplo clique: em um nó, apaga o nó; em um segmento, adiciona um nó ali. */
  function doubleClick(target: Element, world: Point) {
    if (tool !== 'nodes' || !object) return;
    stop();
    const anchor = target.closest('[data-node-index]');
    if (anchor && !anchor.getAttribute('data-handle')) {
      remove([Number(anchor.getAttribute('data-node-index'))]);
      return;
    }
    const segment = target.closest('[data-segment-index]');
    if (!segment) return;
    const index = Number(segment.getAttribute('data-segment-index'));
    apply(insertNode(path, index, closestSegmentParameter(path, index, toLocal(world))), [index + 1]);
  }
  /** Menu do botão direito na ferramenta Forma: segmento (curva/linha) e nó (canto/suave/excluir). */
  function contextItems(target: Element, world: Point): MenuItem[] | null {
    if (tool !== 'nodes' || !object) return null;
    const anchor = target.closest('[data-node-index]'), segment = target.closest('[data-segment-index]');
    if (anchor) {
      const index = Number(anchor.getAttribute('data-node-index')), indexes = selectedNodes.includes(index) ? selectedNodes : [index];
      if (!selectedNodes.includes(index)) setSelectedNodes([index]);
      // Juntar/ligar: duas pontas soltas marcadas (marque uma ponta, Shift+clique na outra).
      const pair = indexes.length === 2 ? indexes as [number, number] : null;
      return [
        { label: indexes.length > 1 ? `Excluir ${indexes.length} nós` : 'Excluir nó', key: 'Delete', run: () => remove(indexes) },
        { label: 'Nó de canto (cúspide)', key: 'C', run:() => apply(indexes.reduce((p, i) => convertNode(p, i, 'corner'), path)) },
        { label: 'Nó suave', key: 'S', run: () => apply(indexes.reduce((p, i) => convertNode(p, i, 'smooth'), path)) },
        { label: 'Nó simétrico', key: 'Y', run: () => apply(indexes.reduce((p, i) => convertNode(p, i, 'symmetric'), path)) },
        { label: 'Para linha (trecho que chega ao nó)', key: 'Shift+L', run: () => apply(segmentsToLine(path, indexes)) },
        { label: 'Para curva (trecho que chega ao nó)', key: 'Shift+U', run: () => apply(segmentsToCurve(path, indexes)) },
        { label: 'Inverter direção', run: () => { const r = reverseDirection(path, indexes); apply(r.path, indexes.map(i => r.map[i])); } },
        // Juntar e quebrar (CorelDRAW: Unir dois nós, Estender curva para fechar, Quebrar curva).
        { label: 'Juntar os 2 nós (viram um só)', key: 'Shift+J', disabled: !pair || !joinNodes(path, pair[0], pair[1]), run: () => { const r = pair && joinNodes(path, pair[0], pair[1]); if (r) { apply(r, []); setMessage('Nós juntados. Ctrl+Z desfaz.'); } } },
        { label: 'Ligar os 2 nós com uma reta', disabled: !pair || !extendToClose(path, pair[0], pair[1]), run: () => { const r = pair && extendToClose(path, pair[0], pair[1]); if (r) { apply(r, []); setMessage('Pontas ligadas com uma reta. Ctrl+Z desfaz.'); } } },
        { label: 'Fechar curva', disabled: !indexes.some(i => { const c = nodeContour(path, i); return !c.closed && c.end - c.start > 2; }), run: () => apply(closeContours(path, indexes)) },
        { label: 'Quebrar curva no nó', key: 'Shift+B', run: () => { apply(breakAtNodes(path, indexes), []); setMessage('Curva quebrada no nó. Arraste o nó para separar as pontas. Ctrl+Z desfaz.'); } },
      ];
    }
    if (!segment) return null;
    const index = Number(segment.getAttribute('data-segment-index')), s = segmentPoints(path, index);
    if (!s) return null;
    return [
      { label: 'Para curva (curvar o trecho)', disabled: s.curved, run: () => apply(segmentToCurve(path, index)) },
      { label: 'Para linha', disabled: !s.curved, run: () => apply(segmentToLine(path, index)) },
      { label: 'Adicionar nó aqui', key: 'Duplo clique', run: () => apply(insertNode(path, index, closestSegmentParameter(path, index, toLocal(world))), [index + 1]) },
      { label: 'Quebrar a curva aqui', run: () => { const t = closestSegmentParameter(path, index, toLocal(world)), withNode = insertNode(path, index, t); apply(breakAtNodes(withNode, [index + 1]), []); setMessage('Curva quebrada no ponto clicado. Ctrl+Z desfaz.'); } },
      { label: 'Excluir este trecho (apagar a linha)', run: () => { const r = deleteSegment(path, index); if (r) { apply(r, []); setMessage('Trecho excluído; os nós ficaram. Para juntar de novo: marque as 2 pontas e use Juntar ou Ligar com reta. Ctrl+Z desfaz.'); } else remove(path.nodes.map((_, i) => i)); } },
    ];
  }
  // Pontos de arredondar: sobre o lado de saída de cada canto entre dois lados retos, perto do nó (como no retângulo).
  const candidates = object ? filletCandidates(path) : [];
  const shown = candidates.length <= 80 ? candidates : candidates.filter(i => selectedNodes.includes(i));
  const fillets = object && !drag.current ? shown.map(index => {
    const m = matrixOf(object), n = path.nodes[index], f = filletNeighbors(path, index)!, a = transformPoint(m, n), b = transformPoint(m, f.next);
    // Só em lados com pelo menos 40 px na tela: em lados curtos o ponto ficaria em cima dos nós e roubaria o clique.
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, d = 14 / viewport.zoom;
    return len * viewport.zoom < 40 ? null : { index, x: a.x + (b.x - a.x) / len * d, y: a.y + (b.y - a.y) / len * d };
  }).filter((f): f is { index: number; x: number; y: number } => !!f) : [];
  // Alças de Esticar/escalar ou Girar/inclinar nós: com 2 ou mais nós marcados e um dos dois botões ligado.
  const box = object && !drag.current && options.transform !== 'none' && selectedNodes.length >= 2 ? worldNodeBox(path, selectedNodes, matrixOf(object)) : null;
  const nodeBox = box && options.transform !== 'none' ? { ...box, mode: options.transform } : null;
  return { path, object, marquee, fillets, nodeBox, down, move, stop, doubleClick, contextItems, isDragging: () => drag.current !== null || marqueeRef.current !== null };
}
