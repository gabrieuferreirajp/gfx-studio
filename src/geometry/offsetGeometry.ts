import type { PathCommand } from '../document/model.ts';
import { splitContours } from './compoundPaths.ts';

/**
 * Motor de deslocamento (offset) rápido, sem Paper.js: achata as curvas, desloca o polígono de uma vez
 * (cantos redondos, em esquadria ou chanfrados), limpa as sobreposições pela regra de preenchimento e
 * ajusta curvas Bézier no resultado (um círculo volta a ter poucas curvas). Base do Contorno, de
 * Converter contorno em objeto, da Borracha e da Linha de corte.
 */
export type Pt = { x: number; y: number };
/** Contorno fechado (sem repetir o 1º ponto); `sharp` marca os cantos vivos, que o ajuste de curvas mantém. */
export interface Ring { pts: Pt[]; sharp: boolean[] }
export interface Line extends Ring { closed: boolean }
export type JoinKind = 'miter' | 'round' | 'bevel';
export type CapKind = 'butt' | 'round' | 'square';
/** `positive`: só o que tem enrolamento positivo (união de anéis já limpos). */
export type FillRule = 'nonzero' | 'evenodd' | 'positive';
/** Milímetro em unidades do documento (96 por polegada). */
export const MM = 96 / 25.4;
const STEP = Math.PI / 12, SHARP = 5 * Math.PI / 180, MITER_LIMIT = 9 * Math.PI / 180;

/** Precisões do deslocamento `d`: curvas ajustadas a menos de min(0,05 mm, d/10); achatamento com metade disso (no máximo 0,02 mm). */
export function offsetTolerances(d: number) {
  const fit = Math.max(0.002 * MM, Math.min(0.05 * MM, Math.abs(d) / 10 || 0.05 * MM));
  return { fit, flat: Math.min(0.02 * MM, fit / 2) };
}
const angle = (a: Pt, b: Pt) => Math.abs(Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y));
const sub = (a: Pt, b: Pt) => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: Pt) => Math.hypot(a.x, a.y);
export const ringArea = (pts: Pt[]) => { let s = 0; for (let i = 0, n = pts.length; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; s += a.x * b.y - b.x * a.y; } return s / 2; };

/** Achata os comandos (erro de corda até `tol`, no máximo 15° por trecho) marcando cantos vivos entre comandos. */
export function flattenCommands(commands: PathCommand[], tol: number): Line[] {
  const out: Line[] = [];
  for (const contour of splitContours(commands)) {
    const pts: Pt[] = [], sharp: boolean[] = [];
    let cur: Pt = { x: 0, y: 0 }, start: Pt = cur, closed = false;
    const push = (p: Pt, s: boolean) => { const last = pts.at(-1); if (last && Math.abs(last.x - p.x) < 1e-9 && Math.abs(last.y - p.y) < 1e-9) { if (s) sharp[sharp.length - 1] = true; return false; } pts.push(p); sharp.push(s); return true; };
    for (const c of contour) {
      if (c.type === 'M') { cur = start = { x: c.x, y: c.y }; push(cur, false); continue; }
      if (c.type === 'Z') { closed = true; continue; }
      const p = { x: c.x, y: c.y };
      if (c.type !== 'C') { if (len(sub(p, cur)) < 1e-9) continue; push(p, false); cur = p; continue; }
      const c1 = { x: c.x1, y: c.y1 }, c2 = { x: c.x2, y: c.y2 };
      if (![sub(c1, cur), sub(c2, cur), sub(p, cur)].some(v => len(v) > 1e-9)) continue;
      const m = Math.max(len({ x: cur.x - 2 * c1.x + c2.x, y: cur.y - 2 * c1.y + c2.y }), len({ x: c1.x - 2 * c2.x + p.x, y: c1.y - 2 * c2.y + p.y }));
      const legs = [sub(c1, cur), sub(c2, c1), sub(p, c2)].filter(v => len(v) > 1e-9);
      let turn = 0; for (let i = 1; i < legs.length; i++) turn += angle(legs[i - 1], legs[i]);
      const n = Math.max(1, Math.min(2000, Math.max(Math.ceil(Math.sqrt(0.75 * m / tol)), Math.ceil(turn / STEP))));
      for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; push({ x: u * u * u * cur.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p.x, y: u * u * u * cur.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p.y }, false); }
      cur = p;
    }
    if (closed && len(sub(cur, start)) > 1e-9) push(start, false);
    if (pts.length < 2) continue;
    const isClosed = closed || len(sub(pts[0], pts.at(-1)!)) < 1e-9;
    if (isClosed && pts.length > 1 && len(sub(pts[0], pts.at(-1)!)) < 1e-9) { pts.pop(); sharp.pop(); }
    if (pts.length < 2) continue;
    // Cantos pelo ângulo nos vértices (acima de 30°, o dobro do máximo de um trecho de curva); pontas de linha aberta também.
    for (let i = 0; i < pts.length; i++) {
      if (!isClosed && (i === 0 || i === pts.length - 1)) { sharp[i] = true; continue; }
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      sharp[i] = angle(sub(b, a), sub(c, b)) > 2 * STEP || sharp[i];
    }
    out.push({ pts, sharp, closed: isClosed });
  }
  return out;
}

/** Marca como cantos os vértices onde comandos se encontram com quebra de tangente acima de 5°. */
export function flattenWithCorners(commands: PathCommand[], tol: number): Line[] {
  const lines = flattenCommands(commands, tol);
  // Pontos de comando: vértices exatos dos comandos (os demais vêm da subdivisão das curvas).
  const corners = new Set<string>(), key = (p: Pt) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`;
  for (const contour of splitContours(commands)) {
    let cur: Pt = { x: 0, y: 0 }, start = cur, firstIn: Pt | null = null;
    const ends: { p: Pt; tin: Pt; tout: Pt | null }[] = [];
    for (const c of contour) {
      if (c.type === 'M') { cur = start = { x: c.x, y: c.y }; continue; }
      if (c.type === 'Z') { if (len(sub(cur, start)) > 1e-9) { const d = sub(start, cur); if (ends.length) ends[ends.length - 1].tout = d; ends.push({ p: start, tin: d, tout: null }); cur = start; } continue; }
      const p = { x: c.x, y: c.y };
      const tin = c.type !== 'C' ? sub(p, cur) : [sub(p, { x: c.x2, y: c.y2 }), sub(p, { x: c.x1, y: c.y1 }), sub(p, cur)].find(v => len(v) > 1e-9) ?? { x: 0, y: 0 };
      const tout = c.type !== 'C' ? sub(p, cur) : [sub({ x: c.x1, y: c.y1 }, cur), sub({ x: c.x2, y: c.y2 }, cur), sub(p, cur)].find(v => len(v) > 1e-9) ?? { x: 0, y: 0 };
      if (len(sub(p, cur)) < 1e-9 && c.type === 'L') continue;
      if (ends.length) ends[ends.length - 1].tout = tout; else firstIn = tout;
      ends.push({ p, tin, tout: null }); cur = p;
    }
    const closed = contour.at(-1)?.type === 'Z';
    if (closed && ends.length && firstIn) ends[ends.length - 1].tout = firstIn;
    for (const e of ends) if (e.tout && len(e.tin) > 1e-9 && len(e.tout) > 1e-9 && angle(e.tin, e.tout) > SHARP) corners.add(key(e.p));
  }
  for (const l of lines) l.pts.forEach((p, i) => { if (corners.has(key(p))) l.sharp[i] = true; });
  return lines;
}

/**
 * Contornos da região onde o enrolamento satisfaz a regra, com o interior à esquerda (área positiva nos externos,
 * negativa nos furos). Coordenadas arredondadas numa grade fina (2^-24 do tamanho) para cálculos exatos de orientação.
 */
export function fillRegion(rings: Ring[], rule: FillRule): Ring[] {
  const inside = rule === 'evenodd' ? (w: number) => (w & 1) === 1 : rule === 'positive' ? (w: number) => w > 0 : (w: number) => w !== 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings) for (const p of r.pts) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
  if (!(maxX >= minX)) return [];
  const span = Math.max(maxX - minX, maxY - minY, 1e-9), q = span / 16777216;
  // Vértices únicos.
  const vx: number[] = [], vy: number[] = [], vs: number[] = [], ids = new Map<number, number>();
  const vertex = (X: number, Y: number, s: boolean) => { const k = X * 33554432 + Y; let id = ids.get(k); if (id === undefined) { id = vx.length; ids.set(k, id); vx.push(X); vy.push(Y); vs.push(s ? 1 : 0); } else if (s) vs[id] = 1; return id; };
  const ea: number[] = [], eb: number[] = [];
  for (const r of rings) {
    if (r.pts.length < 2) continue;
    const vids = r.pts.map((p, i) => vertex(Math.round((p.x - minX) / q), Math.round((p.y - minY) / q), r.sharp[i]));
    for (let i = 0; i < vids.length; i++) { const a = vids[i], b = vids[(i + 1) % vids.length]; if (a !== b) { ea.push(a); eb.push(b); } }
  }
  const n = ea.length;
  if (!n) return [];
  // Grade espacial para achar cruzamentos: cada aresta entra nas células que atravessa.
  let total = 0; for (let i = 0; i < n; i++) total += Math.hypot(vx[eb[i]] - vx[ea[i]], vy[eb[i]] - vy[ea[i]]);
  const W = Math.round((maxX - minX) / q) + 1, H = Math.round((maxY - minY) / q) + 1;
  const cell = Math.max(total / n, Math.sqrt(W * H / n) * 1.5, 1), cols = Math.floor(W / cell) + 1, rows = Math.floor(H / cell) + 1;
  const cells: number[][] = new Array(cols * rows);
  for (let e = 0; e < n; e++) {
    const ax = vx[ea[e]], ay = vy[ea[e]], bx = vx[eb[e]], by = vy[eb[e]], x0 = Math.min(ax, bx), x1 = Math.max(ax, bx);
    const c0 = Math.max(0, Math.floor((x0 - 1) / cell)), c1 = Math.min(cols - 1, Math.floor((x1 + 1) / cell));
    for (let c = c0; c <= c1; c++) {
      let ya: number, yb: number;
      if (ax === bx) { ya = ay; yb = by; } else { const xl = Math.max(x0, c * cell), xr = Math.min(x1, (c + 1) * cell), k = (by - ay) / (bx - ax); ya = ay + (xl - ax) * k; yb = ay + (xr - ax) * k; }
      const r0 = Math.max(0, Math.floor((Math.min(ya, yb) - 1) / cell)), r1 = Math.min(rows - 1, Math.floor((Math.max(ya, yb) + 1) / cell));
      for (let r = r0; r <= r1; r++) { const i = r * cols + c; (cells[i] ??= []).push(e); }
    }
  }
  const splitE: number[] = [], splitV: number[] = [];
  const cellOf = (x: number, y: number) => Math.min(rows - 1, Math.max(0, Math.floor(y / cell))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x / cell)));
  const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const between = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => (px - ax) * (bx - ax) + (py - ay) * (by - ay) > 0 && (px - bx) * (ax - bx) + (py - by) * (ay - by) > 0;
  for (let ci = 0; ci < cells.length; ci++) {
    const list = cells[ci]; if (!list || list.length < 2) continue;
    for (let s = 0; s < list.length; s++) for (let t = s + 1; t < list.length; t++) {
      let i = list[s], j = list[t]; if (i === j) continue; if (i > j) { const k = i; i = j; j = k; }
      const A = ea[i], B = eb[i], C = ea[j], D = eb[j];
      const ax = vx[A], ay = vy[A], bx = vx[B], by = vy[B], cx = vx[C], cy = vy[C], dx = vx[D], dy = vy[D];
      if (Math.max(ax, bx) < Math.min(cx, dx) || Math.max(cx, dx) < Math.min(ax, bx) || Math.max(ay, by) < Math.min(cy, dy) || Math.max(cy, dy) < Math.min(ay, by)) continue;
      const o1 = orient(ax, ay, bx, by, cx, cy), o2 = orient(ax, ay, bx, by, dx, dy), o3 = orient(cx, cy, dx, dy, ax, ay), o4 = orient(cx, cy, dx, dy, bx, by);
      if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
        const tt = o3 / (o3 - o4), px = ax + tt * (bx - ax), py = ay + tt * (by - ay);
        if (cellOf(px, py) !== ci) continue;
        const v = vertex(Math.round(px), Math.round(py), true);
        if (v !== A && v !== B) { splitE.push(i); splitV.push(v); }
        if (v !== C && v !== D) { splitE.push(j); splitV.push(v); }
        continue;
      }
      // Toques e trechos sobrepostos: a ponta de uma aresta sobre o meio da outra divide a outra.
      if (o1 === 0 && C !== A && C !== B && between(cx, cy, ax, ay, bx, by) && cellOf(cx, cy) === ci) { splitE.push(i); splitV.push(C); }
      if (o2 === 0 && D !== A && D !== B && between(dx, dy, ax, ay, bx, by) && cellOf(dx, dy) === ci) { splitE.push(i); splitV.push(D); }
      if (o3 === 0 && A !== C && A !== D && between(ax, ay, cx, cy, dx, dy) && cellOf(ax, ay) === ci) { splitE.push(j); splitV.push(A); }
      if (o4 === 0 && B !== C && B !== D && between(bx, by, cx, cy, dx, dy) && cellOf(bx, by) === ci) { splitE.push(j); splitV.push(B); }
    }
  }
  // Trechos entre divisões; trechos iguais (mesmos vértices) somam a multiplicidade no sentido menor → maior.
  const byEdge = new Map<number, number[]>();
  for (let k = 0; k < splitE.length; k++) { const l = byEdge.get(splitE[k]); if (l) l.push(splitV[k]); else byEdge.set(splitE[k], [splitV[k]]); }
  const V = vx.length, pieceOf = new Map<number, number>(), pLo: number[] = [], pHi: number[] = [], pK: number[] = [];
  const addPiece = (a: number, b: number) => {
    if (a === b) return;
    const lo = a < b ? a : b, hi = a < b ? b : a, key = lo * V + hi, dir = a < b ? 1 : -1;
    const p = pieceOf.get(key); if (p === undefined) { pieceOf.set(key, pLo.length); pLo.push(lo); pHi.push(hi); pK.push(dir); } else pK[p] += dir;
  };
  for (let e = 0; e < n; e++) {
    const extra = byEdge.get(e), A = ea[e], B = eb[e];
    if (!extra) { addPiece(A, B); continue; }
    const ax = vx[A], ay = vy[A], ux = vx[B] - ax, uy = vy[B] - ay;
    const sorted = [...new Set(extra)].sort((p, r) => ((vx[p] - ax) * ux + (vy[p] - ay) * uy) - ((vx[r] - ax) * ux + (vy[r] - ay) * uy));
    let prev = A; for (const v of sorted) { addPiece(prev, v); prev = v; } addPiece(prev, B);
  }
  const live: number[] = []; for (let p = 0; p < pK.length; p++) if (pK[p] !== 0) live.push(p);
  if (!live.length) return [];
  // Adjacência (trechos vivos por vértice).
  const deg = new Int32Array(V); for (const p of live) { deg[pLo[p]]++; deg[pHi[p]]++; }
  const startAt = new Int32Array(V + 1); for (let v = 0; v < V; v++) startAt[v + 1] = startAt[v] + deg[v];
  const fillAt = startAt.slice(0, V), adj = new Int32Array(startAt[V]);
  for (const p of live) { adj[fillAt[pLo[p]]++] = p; adj[fillAt[pHi[p]]++] = p; }
  // Faixas para o raio de contagem do enrolamento (horizontais para raios em +x, verticais para +y).
  const bandCount = Math.max(1, Math.min(4096, Math.ceil(Math.sqrt(live.length)))), bandsY: number[][] = [], bandsX: number[][] = [];
  const bh = H / bandCount, bw = W / bandCount;
  for (let b = 0; b < bandCount; b++) { bandsY.push([]); bandsX.push([]); }
  for (const p of live) {
    const ay = vy[pLo[p]], by = vy[pHi[p]], ax = vx[pLo[p]], bx = vx[pHi[p]];
    for (let b = Math.max(0, Math.floor(Math.min(ay, by) / bh)), e = Math.min(bandCount - 1, Math.floor(Math.max(ay, by) / bh)); b <= e; b++) bandsY[b].push(p);
    for (let b = Math.max(0, Math.floor(Math.min(ax, bx) / bw)), e = Math.min(bandCount - 1, Math.floor(Math.max(ax, bx) / bw)); b <= e; b++) bandsX[b].push(p);
  }
  const wL = new Float64Array(pK.length), wR = new Float64Array(pK.length), done = new Uint8Array(pK.length);
  const classify = (p: number) => {
    const ax = vx[pLo[p]], ay = vy[pLo[p]], bx = vx[pHi[p]], by = vy[pHi[p]], mx = (ax + bx) / 2, my = (ay + by) / 2, Dx = bx - ax, Dy = by - ay;
    let w = 0, left: boolean;
    if (Math.abs(Dy) >= Math.abs(Dx)) {
      for (const r of bandsY[Math.min(bandCount - 1, Math.max(0, Math.floor(my / bh)))]) {
        if (r === p) continue;
        const y1 = vy[pLo[r]], y2 = vy[pHi[r]]; if ((y1 > my) === (y2 > my)) continue;
        const x1 = vx[pLo[r]], x2 = vx[pHi[r]], x = x1 + (my - y1) * (x2 - x1) / (y2 - y1);
        if (x > mx) w += (y2 > y1 ? 1 : -1) * pK[r];
      }
      left = Dy < 0;
    } else {
      for (const r of bandsX[Math.min(bandCount - 1, Math.max(0, Math.floor(mx / bw)))]) {
        if (r === p) continue;
        const x1 = vx[pLo[r]], x2 = vx[pHi[r]]; if ((x1 > mx) === (x2 > mx)) continue;
        const y1 = vy[pLo[r]], y2 = vy[pHi[r]], y = y1 + (mx - x1) * (y2 - y1) / (x2 - x1);
        if (y > my) w += (x2 < x1 ? 1 : -1) * pK[r];
      }
      left = Dx > 0;
    }
    if (left) { wL[p] = w; wR[p] = w - pK[p]; } else { wR[p] = w; wL[p] = w + pK[p]; }
    done[p] = 1;
  };
  // O enrolamento só muda em vértices de encontro: ao longo de uma cadeia de vértices de grau 2 ele se repete.
  const propagate = (p: number) => {
    for (const end of [pHi[p], pLo[p]]) {
      let cur = p, v = end;
      while (deg[v] === 2) {
        const q = adj[startAt[v]] === cur ? adj[startAt[v] + 1] : adj[startAt[v]];
        if (done[q]) break;
        // Sentido de viagem: saindo de `cur` por `v`. Se `q` começa (lo) em v, segue o mesmo sentido.
        const travelSame = (v === pHi[cur]) === (v === pLo[q]);
        if (travelSame) { wL[q] = wL[cur]; wR[q] = wR[cur]; } else { wL[q] = wR[cur]; wR[q] = wL[cur]; }
        done[q] = 1; cur = q; v = pLo[q] === v ? pHi[q] : pLo[q];
      }
    }
  };
  for (const p of live) if (!done[p]) { classify(p); propagate(p); }
  // Meias-arestas da borda, com o interior à esquerda.
  const hFrom: number[] = [], hTo: number[] = [];
  for (const p of live) {
    const l = inside(wL[p]), r = inside(wR[p]);
    if (l && !r) { hFrom.push(pLo[p]); hTo.push(pHi[p]); } else if (r && !l) { hFrom.push(pHi[p]); hTo.push(pLo[p]); }
  }
  const outDeg = new Int32Array(V); for (const f of hFrom) outDeg[f]++;
  const outStart = new Int32Array(V + 1); for (let v = 0; v < V; v++) outStart[v + 1] = outStart[v] + outDeg[v];
  const outFill = outStart.slice(0, V), outs = new Int32Array(hFrom.length);
  for (let h = 0; h < hFrom.length; h++) outs[outFill[hFrom[h]]++] = h;
  const used = new Uint8Array(hFrom.length), result: Ring[] = [];
  const next = (h: number, startH: number) => {
    const v = hTo[h], s = outStart[v], e = outStart[v + 1];
    if (e - s === 1) return outs[s];
    const dx = vx[v] - vx[hFrom[h]], dy = vy[v] - vy[hFrom[h]];
    let best = -1, bestTurn = -Infinity, bestFree = -1, bestFreeTurn = -Infinity;
    for (let k = s; k < e; k++) {
      const o = outs[k], ox = vx[hTo[o]] - vx[v], oy = vy[hTo[o]] - vy[v], turn = Math.atan2(dx * oy - dy * ox, dx * ox + dy * oy);
      if (turn > bestTurn) { bestTurn = turn; best = o; }
      if ((!used[o] || o === startH) && turn > bestFreeTurn) { bestFreeTurn = turn; bestFree = o; }
    }
    return best >= 0 && (!used[best] || best === startH) ? best : bestFree;
  };
  for (let h0 = 0; h0 < hFrom.length; h0++) {
    if (used[h0]) continue;
    const pts: Pt[] = [], sharp: boolean[] = [];
    let h = h0;
    while (h >= 0 && !used[h]) {
      used[h] = 1; const v = hFrom[h];
      pts.push({ x: minX + vx[v] * q, y: minY + vy[v] * q }); sharp.push(vs[v] === 1 || outDeg[v] > 1);
      const nh = next(h, h0); if (nh === h0) break; h = nh;
    }
    if (pts.length >= 3 && Math.abs(ringArea(pts)) > q * q * 64) result.push({ pts, sharp });
  }
  return result;
}

/** Deslocamento bruto de um anel para a direita do percurso (para fora nos externos) por `d`; `caps` trata pontas de linha aberta. */
function rawOffset(ring: Ring, d: number, join: JoinKind, tol: number, caps?: Map<number, CapKind>): Ring {
  const P = ring.pts, n = P.length, out: Pt[] = [], flags: boolean[] = [];
  const e: Pt[] = [], L: number[] = [];
  for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1e-12; e.push({ x: (b.x - a.x) / l, y: (b.y - a.y) / l }); L.push(l); }
  const ad = Math.abs(d), arcStep = ad > tol ? Math.min(STEP, 2 * Math.acos(1 - tol / ad)) : STEP;
  const emit = (x: number, y: number, s: boolean) => { out.push({ x, y }); flags.push(s); };
  // Quanto cada canto interno avança sobre as arestas vizinhas (o atalho só vale se as duas pontas de cada aresta cabem nela).
  const ov = P.map((_, i) => { const e1 = e[(i - 1 + n) % n], e2 = e[i], cross = e1.x * e2.y - e1.y * e2.x, turn = Math.atan2(cross, e1.x * e2.x + e1.y * e2.y); return turn * d < 0 && Math.abs(turn) < Math.PI * 0.99 ? ad * Math.tan(Math.abs(turn) / 2) : 0; });
  for (let i = 0; i < n; i++) {
    const p = P[i], e1 = e[(i - 1 + n) % n], e2 = e[i], n1 = { x: e1.y, y: -e1.x }, n2 = { x: e2.y, y: -e2.x };
    const cross = e1.x * e2.y - e1.y * e2.x, dot = e1.x * e2.x + e1.y * e2.y;
    let turn = Math.atan2(cross, dot);
    const reversal = dot < -0.999999 && Math.abs(cross) < 1e-6, cap = caps?.get(i);
    if (cap === 'butt') { emit(p.x + n1.x * d, p.y + n1.y * d, true); emit(p.x + n2.x * d, p.y + n2.y * d, true); continue; }
    if (cap === 'square') { emit(p.x + (n1.x + e1.x) * d, p.y + (n1.y + e1.y) * d, true); emit(p.x + (n2.x + e1.x) * d, p.y + (n2.y + e1.y) * d, true); continue; }
    if (reversal) turn = Math.PI * Math.sign(d);
    const sharpIn = ring.sharp[i];
    if (!reversal && Math.abs(turn) * ad < tol * 0.25) { const mx = n1.x + n2.x, my = n1.y + n2.y, ml = Math.hypot(mx, my) || 1; emit(p.x + mx / ml * d, p.y + my / ml * d, false); continue; }
    if (turn * d > 0 || reversal) {
      // Lado externo da curva: junção (vértices de curva suave são sempre redondos, como a própria curva).
      const kind: JoinKind = cap === 'round' || !sharpIn ? 'round' : join;
      if (kind === 'miter' && Math.PI - Math.abs(turn) >= MITER_LIMIT) { const k = d / (1 + n1.x * n2.x + n1.y * n2.y); emit(p.x + (n1.x + n2.x) * k, p.y + (n1.y + n2.y) * k, true); continue; }
      if (kind !== 'round') { emit(p.x + n1.x * d, p.y + n1.y * d, true); emit(p.x + n2.x * d, p.y + n2.y * d, true); continue; }
      const m = Math.max(1, Math.ceil(Math.abs(turn) / arcStep));
      // Virada menor que um passo do arco: o ponto de esquadria fica dentro da precisão e evita pontos colados.
      if (m === 1 && !reversal) { const k = d / (1 + n1.x * n2.x + n1.y * n2.y); emit(p.x + (n1.x + n2.x) * k, p.y + (n1.y + n2.y) * k, false); continue; }
      for (let k = 0; k <= m; k++) { const t = turn * k / m, c = Math.cos(t), s = Math.sin(t); emit(p.x + (n1.x * c - n1.y * s) * d, p.y + (n1.x * s + n1.y * c) * d, false); }
      continue;
    }
    // Lado interno: as linhas deslocadas se cruzam; se o cruzamento cai dentro das duas arestas, basta ele.
    if (ov[i] > 0 && ov[i] + ov[(i - 1 + n) % n] < L[(i - 1 + n) % n] && ov[i] + ov[(i + 1) % n] < L[i]) { const k = d / (1 + n1.x * n2.x + n1.y * n2.y); emit(p.x + (n1.x + n2.x) * k, p.y + (n1.y + n2.y) * k, sharpIn); continue; }
    emit(p.x + n1.x * d, p.y + n1.y * d, sharpIn); emit(p.x, p.y, true); emit(p.x + n2.x * d, p.y + n2.y * d, sharpIn);
  }
  return { pts: out, sharp: flags };
}
/** Desloca uma região limpa (resultado de `fillRegion`) por `d` (positivo cresce, negativo encolhe). */
export function offsetRegion(rings: Ring[], d: number, join: JoinKind = 'round', tol = offsetTolerances(d).flat): Ring[] {
  if (Math.abs(d) < 1e-12) return rings;
  return fillRegion(rings.filter(r => r.pts.length >= 3).map(r => rawOffset(r, d, join, tol)), 'positive');
}
/** Área de um traço de meia largura `r` sobre as linhas (abertas com pontas, fechadas dos dois lados). */
export function strokeRegion(lines: Line[], r: number, join: JoinKind = 'round', cap: CapKind = 'round', tol = offsetTolerances(r).flat): Ring[] {
  const raw: Ring[] = [];
  for (const l of lines) {
    if (l.pts.length < 2) continue;
    if (l.closed && l.pts.length >= 3) { raw.push(rawOffset(l, r, join, tol)); raw.push(rawOffset({ pts: [...l.pts].reverse(), sharp: [...l.sharp].reverse() }, r, join, tol)); continue; }
    // Linha aberta: ida e volta num anel só; as duas viradas de 180° são as pontas.
    const m = l.pts.length, pts = [...l.pts, ...l.pts.slice(1, m - 1).reverse()], sharp = [...l.sharp, ...l.sharp.slice(1, m - 1).reverse()];
    raw.push(rawOffset({ pts, sharp }, r, join, tol, new Map([[0, cap], [m - 1, cap]])));
  }
  return fillRegion(raw, 'positive');
}
/** Região preenchida dos comandos (curvas abertas fecham como no preenchimento SVG), já limpa pela regra. */
export function commandsRegion(commands: PathCommand[], rule: 'nonzero' | 'evenodd' = 'nonzero', tol = 0.02 * MM): Ring[] {
  return fillRegion(flattenWithCorners(commands, tol).filter(l => l.pts.length >= 3), rule);
}
/** Separa a região em ilhas: cada contorno externo com os furos que ficam dentro dele. */
export function regionIslands(rings: Ring[]): Ring[][] {
  const outers = rings.filter(r => ringArea(r.pts) > 0).map(r => ({ r, area: ringArea(r.pts), holes: [] as Ring[] }));
  for (const h of rings.filter(r => ringArea(r.pts) <= 0)) {
    const p = h.pts[0]; let best: typeof outers[number] | null = null;
    for (const o of outers) if (pointIn(o.r.pts, p) && (!best || o.area < best.area)) best = o;
    best?.holes.push(h);
  }
  return outers.map(o => [o.r, ...o.holes]);
}
export function pointIn(poly: Pt[], p: Pt) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c; }
  return c;
}

type Cubic = [Pt, Pt, Pt, Pt];
const add = (a: Pt, b: Pt) => ({ x: a.x + b.x, y: a.y + b.y }), mul = (a: Pt, k: number) => ({ x: a.x * k, y: a.y * k }), dotp = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const norm = (a: Pt) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const bez = (b: Cubic, t: number) => { const u = 1 - t; return { x: u * u * u * b[0].x + 3 * u * u * t * b[1].x + 3 * u * t * t * b[2].x + t * t * t * b[3].x, y: u * u * u * b[0].y + 3 * u * u * t * b[1].y + 3 * u * t * t * b[2].y + t * t * t * b[3].y }; };
/** Ajuste de curvas (Schneider, Graphics Gems): mínimos quadrados com tangentes fixas e reparametrização de Newton. */
function fitCubic(P: Pt[], first: number, last: number, t1: Pt, t2: Pt, tol2: number, out: Cubic[], depth: number) {
  const p0 = P[first], p3 = P[last], count = last - first + 1;
  if (count === 2 || depth > 24) { if (depth > 24) { for (let i = first; i < last; i++) out.push([P[i], P[i], P[i + 1], P[i + 1]]); return; } const dist = len(sub(p3, p0)) / 3; out.push([p0, add(p0, mul(t1, dist)), add(p3, mul(t2, dist)), p3]); return; }
  let u = [0]; for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + len(sub(P[i], P[i - 1])));
  const total = u[u.length - 1] || 1; u = u.map(v => v / total);
  const generate = (u: number[]): Cubic => {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let i = 0; i < count; i++) {
      const t = u[i], s = 1 - t, b0 = s * s * s, b1 = 3 * s * s * t, b2 = 3 * s * t * t, b3 = t * t * t, a1 = mul(t1, b1), a2 = mul(t2, b2);
      c00 += dotp(a1, a1); c01 += dotp(a1, a2); c11 += dotp(a2, a2);
      const tmp = sub(P[first + i], add(mul(p0, b0 + b1), mul(p3, b2 + b3)));
      x0 += dotp(a1, tmp); x1 += dotp(a2, tmp);
    }
    const det = c00 * c11 - c01 * c01, seg = len(sub(p3, p0));
    let al = Math.abs(det) > 1e-12 ? (x0 * c11 - x1 * c01) / det : 0, ar = Math.abs(det) > 1e-12 ? (c00 * x1 - c01 * x0) / det : 0;
    if (al < seg * 1e-6 || ar < seg * 1e-6 || al > seg * 4 || ar > seg * 4) al = ar = seg / 3;
    return [p0, add(p0, mul(t1, al)), add(p3, mul(t2, ar)), p3];
  };
  const error = (b: Cubic, u: number[]) => { let max = 0, at = Math.floor(count / 2); for (let i = 1; i < count - 1; i++) { const p = bez(b, u[i]), dd = (p.x - P[first + i].x) ** 2 + (p.y - P[first + i].y) ** 2; if (dd >= max) { max = dd; at = i; } } return { max, at: first + at }; };
  let b = generate(u), err = error(b, u);
  if (err.max < tol2) { out.push(b); return; }
  if (err.max < tol2 * 16) {
    for (let k = 0; k < 6; k++) {
      u = u.map((t, i) => {
        const q = b, p = P[first + i], d1 = [mul(sub(q[1], q[0]), 3), mul(sub(q[2], q[1]), 3), mul(sub(q[3], q[2]), 3)], d2 = [mul(sub(d1[1], d1[0]), 2), mul(sub(d1[2], d1[1]), 2)];
        const s = 1 - t, qt = bez(q, t), q1 = add(add(mul(d1[0], s * s), mul(d1[1], 2 * s * t)), mul(d1[2], t * t)), q2 = add(mul(d2[0], s), mul(d2[1], t));
        const num = dotp(sub(qt, p), q1), den = dotp(q1, q1) + dotp(sub(qt, p), q2);
        return Math.abs(den) < 1e-12 ? t : Math.min(1, Math.max(0, t - num / den));
      });
      b = generate(u); err = error(b, u);
      if (err.max < tol2) { out.push(b); return; }
    }
  }
  const split = Math.min(last - 1, Math.max(first + 1, err.at)), center = norm(sub(P[split - 1], P[split + 1]));
  fitCubic(P, first, split, t1, center, tol2, out, depth + 1);
  fitCubic(P, split, last, mul(center, -1), t2, tol2, out, depth + 1);
}
const straight = (P: Pt[], a: number, b: number, tol: number) => {
  const p = P[a], q = P[b], d = sub(q, p), l = len(d); if (l < 1e-12) return true;
  for (let i = a + 1; i < b; i++) if (Math.abs((P[i].x - p.x) * d.y - (P[i].y - p.y) * d.x) / l > tol) return false;
  return true;
};
/** Caminho do documento a partir dos anéis: trechos retos viram L e o resto curvas ajustadas com erro até `tol`. */
export function ringsToCommands(rings: Ring[], tol: number): PathCommand[] {
  const out: PathCommand[] = [], tol2 = tol * tol;
  for (const ring of rings) {
    const P = ring.pts, n = P.length; if (n < 3) continue;
    // Quebras: cantos vivos (tangentes de cada lado) e emendas suaves com a tangente dada (pontas de trechos retos longos).
    const tangent: (Pt | null | undefined)[] = new Array(n), L = P.map((p, i) => len(sub(P[(i + 1) % n], p)));
    P.forEach((p, i) => { if (ring.sharp[i] || angle(sub(p, P[(i - 1 + n) % n]), sub(P[(i + 1) % n], p)) > Math.PI / 4.5) tangent[i] = null; });
    for (let i = 0; i < n; i++) if (L[i] > 8 * tol && L[i] > 3 * Math.max(L[(i - 1 + n) % n], L[(i + 1) % n])) { const t = norm(sub(P[(i + 1) % n], P[i])); if (tangent[i] === undefined) tangent[i] = t; if (tangent[(i + 1) % n] === undefined) tangent[(i + 1) % n] = t; }
    // Contorno todo suave: quatro emendas com tangentes centrais (um círculo vira quatro curvas).
    if (!tangent.some(t => t !== undefined)) for (let k = 0; k < 4; k++) { const i = Math.floor(k * n / 4); tangent[i] = norm(sub(P[(i + 1) % n], P[(i - 1 + n) % n])); }
    // Uma emenda só (ex.: um único canto vivo): o trecho iria dela até ela mesma e viraria uma "reta" de comprimento
    // zero — a forma sumia. Acrescenta emendas suaves espalhadas pelo contorno.
    if (tangent.filter(t => t !== undefined).length < 2) { const s = tangent.findIndex(t => t !== undefined); for (let k = 1; k < 4; k++) { const i = (s + Math.floor(k * n / 4)) % n; if (tangent[i] === undefined) tangent[i] = norm(sub(P[(i + 1) % n], P[(i - 1 + n) % n])); } }
    const breaks = tangent.flatMap((t, i) => t === undefined ? [] : [i]);
    out.push({ type: 'M', x: P[breaks[0]].x, y: P[breaks[0]].y });
    for (let k = 0; k < breaks.length; k++) {
      const a = breaks[k], b = breaks[(k + 1) % breaks.length], Q: Pt[] = [];
      for (let i = a; ; i = (i + 1) % n) { Q.push(P[i]); if (Q.length > 1 && i === b) break; }
      if (Q.length === 2 || straight(Q, 0, Q.length - 1, tol)) { out.push({ type: 'L', x: Q[Q.length - 1].x, y: Q[Q.length - 1].y }); continue; }
      const ta = tangent[a], tb = tangent[b], made: Cubic[] = [];
      fitCubic(Q, 0, Q.length - 1, ta ?? norm(sub(Q[1], Q[0])), tb ? mul(tb, -1) : norm(sub(Q[Q.length - 2], Q[Q.length - 1])), tol2, made, 0);
      for (const c of made) out.push({ type: 'C', x1: c[1].x, y1: c[1].y, x2: c[2].x, y2: c[2].y, x: c[3].x, y: c[3].y });
    }
    out.push({ type: 'Z' });
  }
  return out;
}
/** Atalho: desloca a área dos comandos por `d` e devolve o caminho ajustado. */
export function offsetCommands(commands: PathCommand[], d: number, options: { rule?: 'nonzero' | 'evenodd'; join?: JoinKind } = {}): PathCommand[] {
  const tol = offsetTolerances(d), region = commandsRegion(commands, options.rule ?? 'nonzero', tol.flat);
  return ringsToCommands(offsetRegion(region, d, options.join ?? 'round', tol.flat), tol.fit);
}
