import type { PathCommand, VectorObject } from '../document/model.ts';
import { normalizeCommands } from './compoundPaths.ts';
import { mapCommands } from './pathGeometry.ts';
import { worldCommands } from './worldGeometry.ts';
import { MM, commandsRegion, fillRegion, offsetRegion, offsetTolerances, regionIslands, ringsToCommands, type JoinKind, type Ring } from './offsetGeometry.ts';
import { spotByName } from '../workspace/palettes.ts';

/**
 * Linha de corte (CutContour) para plotter de recorte: contorno em volta da arte, com sangria, na cor especial
 * CutContour (sai com esse nome no PDF/EPS para o RIP). Como "Contour Cut" do TraceDraw e do CorelDRAW.
 * Medidas em unidades do documento (px, 96 por polegada).
 */
export interface CutLineOptions {
  /** Distância da arte até a linha de corte (negativa corta por dentro). */
  bleed: number;
  join: JoinKind;
  /** Verdadeiro: a seleção vira uma linha só em volta de tudo (peças sobrepostas ou próximas se juntam); falso: uma linha por objeto. */
  merge: boolean;
  /** `remove` tira os furos internos (só o contorno de fora é cortado). */
  holes: 'keep' | 'remove';
}
export const cutLineDefaults = (): CutLineOptions => ({ bleed: 3 * MM, join: 'round', merge: true, holes: 'keep' });
const supported = (o: VectorObject) => o.type === 'rectangle' || o.type === 'ellipse' || o.type === 'path' || o.type === 'image';
/** Mensagem de erro (ou null) para criar a linha de corte da seleção. */
export function cutLineError(objects: VectorObject[], ids: string[]): string | null {
  const selected = objects.filter(o => ids.includes(o.id) && !o.symbol);
  if (!selected.length) return 'Selecione o que será cortado.';
  if (selected.some(o => !supported(o))) return 'A linha de corte aceita retângulos, elipses, curvas e bitmaps. Converta os textos em curvas (Ctrl+Q).';
  if (selected.length > 2000) return 'Limite de 2.000 objetos por linha de corte.';
  return null;
}
function toObject(world: PathCommand[], name: string): VectorObject | null {
  if (!world.length) return null;
  if (world.length > 10000) throw new Error('A linha de corte passou de 10.000 comandos. Simplifique a arte.');
  const box = normalizeCommands(world), storage = Math.min(1, 9000 / Math.max(box.width, box.height));
  const geometry = normalizeCommands(mapCommands(world, p => ({ x: (p.x - box.x) * storage, y: (p.y - box.y) * storage })));
  const spot = spotByName('CutContour')!;
  return { id: crypto.randomUUID(), type: 'path', name, ...geometry, fill: 'none', fillRule: 'evenodd', stroke: spot.hex, strokeWidth: 1, strokeSpot: spot.name, strokeCmyk: spot.cmyk, transform: [1 / storage, 0, 0, 1 / storage, box.x, box.y] };
}
/** As linhas de corte (objetos novos, prontos para ir ao fim da pilha). */
export function cutLineObjects(objects: VectorObject[], ids: string[], options: CutLineOptions): VectorObject[] {
  const error = cutLineError(objects, ids); if (error) throw new Error(error);
  const sources = objects.filter(o => ids.includes(o.id) && !o.symbol);
  const regionOf = (o: VectorObject): Ring[] => commandsRegion(worldCommands(o), o.fillRule ?? 'nonzero');
  const regions = options.merge ? [fillRegion(sources.flatMap(regionOf), 'positive')] : sources.map(regionOf);
  const tol = offsetTolerances(options.bleed), made: VectorObject[] = [];
  regions.forEach((region, i) => {
    let rings = options.bleed ? offsetRegion(region, options.bleed, options.join, tol.flat) : region;
    if (options.holes === 'remove') rings = regionIslands(rings).map(island => island[0]);
    const line = toObject(ringsToCommands(rings, tol.fit), options.merge ? 'CutContour' : `CutContour ${sources[i]?.name ?? i + 1}`);
    if (line) made.push(line);
  });
  if (!made.length) throw new Error('Não foi possível criar a linha de corte (a sangria negativa apagou a forma?).');
  return made;
}
