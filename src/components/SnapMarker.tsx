import { snapLabels, type Snap } from '../geometry/pointSnap';

/**
 * Marcador de encosto: mostra onde o ponto encostou (nó, meio, centro, borda ou página) com um desenho para cada tipo,
 * o nome ao lado e uma onda curta que se abre quando um encaixe novo "pega" (é a sensação de toque).
 * Tamanhos em pixels de tela: o marcador não cresce nem encolhe com o zoom.
 */
const COLOR: Record<Snap['kind'], string> = { node: '#e8336d', quadrant: '#e8336d', cross: '#e8336d', mid: '#e8336d', center: '#e8336d', edge: '#e8336d', page: '#0a84ff' };
export function SnapMarker({ snap, zoom, label }: { snap: Pick<Snap, 'x' | 'y' | 'kind'>; zoom: number; label?: string }) {
  const k = 1 / zoom, r = 6.5 * k, color = COLOR[snap.kind], { x, y } = snap;
  const stroke = { fill: 'none', stroke: color, strokeWidth: 2.2, vectorEffect: 'non-scaling-stroke' as const };
  const halo = { fill: 'none', stroke: '#fff', strokeWidth: 5, vectorEffect: 'non-scaling-stroke' as const };
  const shape = snap.kind === 'node' || snap.kind === 'page' ? `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}Z`
    : snap.kind === 'mid' ? `M${x} ${y - r * 1.15}L${x + r * 1.1} ${y + r * 0.85}L${x - r * 1.1} ${y + r * 0.85}Z`
    : snap.kind === 'quadrant' ? `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
    : snap.kind === 'cross' ? `M${x - r * 1.2} ${y}L${x + r * 1.2} ${y}M${x} ${y - r * 1.2}L${x} ${y + r * 1.2}`
    : snap.kind === 'center' ? `M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`
    : `M${x - r} ${y}L${x} ${y - r}L${x + r} ${y}L${x} ${y + r}Z`;
  const text = label ?? snapLabels[snap.kind];
  return <g className="snap-marker" pointerEvents="none" aria-hidden="true">
    <circle key={`${x}:${y}:${snap.kind}`} className="snap-pulse" cx={x} cy={y} r={r} style={{ stroke: color }} />
    <path d={shape} {...halo} /><path d={shape} {...stroke} />
    <rect x={x + 11 * k} y={y - 27 * k} width={(text.length * 7.2 + 14) * k} height={19 * k} rx={9.5 * k} fill={color} />
    <text x={x + 18 * k} y={y - 13.5 * k} fontSize={12 * k} fontWeight={700} fill="#fff">{text}</text>
  </g>;
}
