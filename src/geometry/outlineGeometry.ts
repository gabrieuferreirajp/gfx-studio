import type { PathCommand, VectorObject } from '../document/model.ts';
import { mapCommands } from './pathGeometry.ts';
import { normalizeCommands } from './compoundPaths.ts';
import { parseProject } from '../document/persistence.ts';
import { worldCommands } from './worldGeometry.ts';
import type { BooleanResult } from './booleanGeometry.ts';
import { hasOutline, outlineSelectionError } from './outlineSelection.ts';
import { commandsRegion, fillRegion, flattenWithCorners, offsetRegion, offsetTolerances, ringsToCommands, strokeRegion, type Line, type Ring } from './offsetGeometry.ts';
import { strokePlacement } from '../document/paint.ts';

const reversed = (r: Ring): Ring => ({ pts: [...r.pts].reverse(), sharp: [...r.sharp].reverse() });
/** A menos B (B entra com o enrolamento invertido). */
const minus = (a: Ring[], b: Ring[]) => fillRegion([...a, ...b.map(reversed)], 'positive');

/** Tracejado do contorno: cada traço vira uma linha aberta própria (com as pontas escolhidas), como no SVG. */
export function dashLines(lines: Line[], pattern: number[]): Line[] {
  const total = pattern.reduce((s, v) => s + v, 0);
  if (!pattern.length || total <= 0 || pattern.some(v => !(v >= 0))) return lines;
  const out: Line[] = [];
  for (const l of lines) {
    const pts = l.closed ? [...l.pts, l.pts[0]] : l.pts, sharp = l.closed ? [...l.sharp, l.sharp[0]] : l.sharp;
    let k = 0, left = pattern[0], on = true, cur: Line | null = { pts: [pts[0]], sharp: [false], closed: false };
    for (let i = 1; i < pts.length; i++) {
      let a = pts[i - 1]; const b = pts[i];
      let seg = Math.hypot(b.x - a.x, b.y - a.y);
      while (seg > left) {
        const t = left / seg, p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (on && cur) { cur.pts.push(p); cur.sharp.push(false); if (cur.pts.length > 1) out.push(cur); cur = null; }
        else cur = { pts: [p], sharp: [false], closed: false };
        on = !on; seg -= left; a = p; k = (k + 1) % pattern.length; left = pattern[k];
        if (out.length > 20000) throw new Error('Tracejado com traços demais para converter.');
      }
      left -= seg;
      if (on && cur) { cur.pts.push(b); cur.sharp.push(sharp[i]); }
    }
    if (on && cur && cur.pts.length > 1) out.push(cur);
  }
  return out;
}

/**
 * Converter contorno em objeto (Ctrl+Shift+Q): a área exata do traço como ele aparece na tela vira um caminho
 * preenchido com a cor do contorno — mesmas pontas (reta, redonda, quadrada), mesmos cantos (esquadria, redondo,
 * chanfrado), tracejado e posição (centro, dentro, fora). O objeto original mantém o preenchimento, sem contorno.
 */
export function performOutline(objects: VectorObject[], ids: string[]): BooleanResult {
  const error = outlineSelectionError(objects, ids); if (error) throw new Error(error);
  const replaced = new Map<string, VectorObject[]>();
  for (const o of objects.filter(o => ids.includes(o.id) && hasOutline(o))) {
    const commands = worldCommands(o), w = o.strokeWidth!, r = w / 2, tol = offsetTolerances(r);
    const join = o.strokeJoin ?? 'miter', cap = o.strokeCap ?? 'butt', place = strokePlacement(o);
    let rings: Ring[];
    if (place === 'center') {
      let lines = flattenWithCorners(commands, tol.flat);
      if (o.strokeDash?.length) lines = dashLines(lines, o.strokeDash.map(v => v * Math.max(w, 0.5)));
      rings = strokeRegion(lines, r, join, cap, tol.flat);
    } else {
      // Dentro/fora (formas fechadas): o traço inteiro de um lado só da borda.
      const fill = commandsRegion(commands, o.fillRule === 'evenodd' ? 'evenodd' : 'nonzero', tol.flat);
      rings = place === 'outside' ? minus(offsetRegion(fill, w, join, tol.flat), fill) : minus(fill, offsetRegion(fill, -w, join, tol.flat));
    }
    const world: PathCommand[] = ringsToCommands(rings, tol.fit);
    if (!world.length) continue;
    if (world.length > 10000) throw new Error('Resultado excede o limite de 10.000 comandos. Simplifique a curva.');
    const worldBox = normalizeCommands(world), storage = Math.min(1, 9000 / Math.max(worldBox.width, worldBox.height));
    const geometry = normalizeCommands(mapCommands(world, p => ({ x: (p.x - worldBox.x) * storage, y: (p.y - worldBox.y) * storage })));
    const outline: VectorObject = { id: crypto.randomUUID(), type: 'path', name: 'Contorno', ...geometry, fill: o.stroke!, ...(o.strokeCmyk ? { fillCmyk: o.strokeCmyk } : {}), ...(o.strokeSpot ? { fillSpot: o.strokeSpot } : {}), fillRule: 'nonzero', stroke: 'none', strokeWidth: 0, transform: [1 / storage, 0, 0, 1 / storage, worldBox.x, worldBox.y], ...(o.groupPath ? { groupPath: o.groupPath } : {}), ...(o.clipParent ? { clipParent: o.clipParent } : {}) };
    replaced.set(o.id, o.fill !== 'none' || objects.some(c => c.clipParent === o.id) ? [{ ...o, stroke: 'none', strokeWidth: 0 }, outline] : [outline]);
  }
  if (!replaced.size) throw new Error('Nenhum contorno pôde ser convertido.');
  const output = objects.flatMap(o => replaced.get(o.id) ?? [o]);
  parseProject(JSON.stringify({ version: 1, id: 'outline-validation', name: 'Contorno', artboard: { width: 1, height: 1 }, objects: output }));
  return { objects: output, resultId: [...replaced.values()][0].at(-1)!.id };
}
