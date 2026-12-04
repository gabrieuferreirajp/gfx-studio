import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Type, X } from 'lucide-react';
import { useEditor } from '../state/EditorContext';
import { useWorkspace } from './WorkspaceContext';
import { TextControls } from '../components/TextControls';
import { solidFill } from '../document/paint';

/**
 * Painel Caractere (como no Photoshop): aparece ao editar um texto ou ao escolher um texto com a ferramenta Texto.
 * Reúne fonte, estilo, tamanho, espaçamentos, negrito/itálico/sublinhado, caixa das letras e cor.
 * Arraste pelo título para mudar de lugar; o × esconde (Texto › Painel Caractere mostra de novo).
 */
export function CharacterPanel() {
  const { document, selectedIds, dispatch, commitEdit } = useEditor(), { setLayout } = useWorkspace();
  const texts = document.objects.filter(o => o.type === 'text' && selectedIds.includes(o.id));
  const [offset, setOffset] = useState({ x: 0, y: 0 }), drag = useRef<{ x: number; y: number; start: { x: number; y: number } } | null>(null);
  if (!texts.length) return null;
  const color = /^#[0-9a-f]{6}$/i.test(texts[0].fill) ? texts[0].fill : '#000000';
  function move(e: ReactPointerEvent<HTMLElement>) { const d = drag.current; if (d) setOffset({ x: d.start.x + e.clientX - d.x, y: d.start.y + e.clientY - d.y }); }
  return <section className="character-panel" aria-label="Painel Caractere" style={{ transform: `translate(${offset.x}px,${offset.y}px)` }} onPointerDown={e => e.stopPropagation()}>
    <header onPointerDown={e => { if ((e.target as Element).closest('button')) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, start: offset }; }} onPointerMove={move} onPointerUp={() => { drag.current = null; }}>
      <Type size={14} aria-hidden="true" /><strong>Caractere</strong>
      <button type="button" aria-label="Fechar painel Caractere" title="Fechar (Texto › Painel Caractere abre de novo)" onClick={() => setLayout(st => ({ ...st, characterPanelOpen: false }))}><X size={13} /></button>
    </header>
    <TextControls />
    <label className="character-color" title="Cor do texto">Cor:<input type="color" aria-label="Cor do texto" value={color} onChange={e => { const value = e.target.value; commitEdit(); dispatch({ type: 'set-objects', objects: document.objects.map(o => texts.some(t => t.id === o.id) ? solidFill(o, value) : o) }); commitEdit(); }} /><span>{color.toUpperCase()}</span></label>
  </section>;
}
