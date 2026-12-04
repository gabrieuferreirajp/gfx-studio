import type { CornerType, FillGradient, Layer, PathCommand, TransparencyGradient, VectorObject } from '../document/model.ts';
import { MAX_PAGE, MAX_SIZE } from '../document/model.ts';
import type { BlendMode } from '../document/transparency.ts';
import { gradientFraction } from '../document/transparency.ts';
import { multiply, transformPoint, type Matrix } from '../geometry/objectTransforms.ts';
import { mapCommands } from '../geometry/pathGeometry.ts';
import { normalizeCommands } from '../geometry/compoundPaths.ts';
import { approximateMeasure, cssFont, FONT_FAMILY, PT, updateText, type Measure } from '../text/textLayout.ts';
import { cmykToHex } from '../workspace/palettes.ts';
import { validContours } from './svgImport.ts';

/**
 * Importador do formato do TraceDraw (.tdraw: JSON compactado, format_version 2), gerado pelo tracedraw-cli a partir
 * de CDR, PDF, AI, EPS, DXF, EMF, WMF e PLT. Medidas em mm com o eixo y para cima a partir do canto inferior
 * esquerdo da página; cada objeto tem uma matriz afim que vale dentro da matriz do grupo/PowerClip que o contém.
 * O que não tem equivalente no GFX é contado e vira aviso (nunca some sem avisar).
 */
const K = 96 / 25.4;
type J = Record<string, unknown>;
const obj = (v: unknown): J => v && typeof v === 'object' && !Array.isArray(v) ? v as J : {};
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const num = (v: unknown, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const str = (v: unknown) => typeof v === 'string' ? v : '';
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const round = (v: number, digits = 1000) => Math.round(v * digits) / digits;
type Point = { x: number; y: number };

export interface TdrawPage { name: string; width: number; height: number; objects: VectorObject[] }
export interface TdrawFont { family: string; data: string }
export interface TdrawImport { pages: TdrawPage[]; layers: Layer[]; warnings: string[]; fonts: TdrawFont[]; pageCount: number }
/** `pages`: números das páginas (a partir de 1) a importar; ausente = todas. `installedFonts`: famílias instaladas no Windows. */
export interface TdrawOptions { uuid?: () => string; measure?: Measure; installedFonts?: Set<string>; pages?: number[] }

/** Avisos contados (uma linha por tipo, com a quantidade). */
const MESSAGES: Record<string, string> = {
  pattern: 'preenchimento(s) de padrão, textura ou PostScript viraram cor sólida',
  fountainKind: 'degradê(s) cônico(s), quadrado(s) ou de outro tipo foram aproximados por linear/elíptico',
  fountainStops: 'degradê(s) com uma cor só viraram cor sólida',
  unknownColor: 'cor(es) de modelo desconhecido viraram preto',
  arrow: 'ponta(s) de seta foram aproximadas por triângulo',
  arc: 'arco(s) ou fatia(s) de elipse viraram elipse completa',
  textPath: 'texto(s) em caminho viraram texto comum (sem o caminho)',
  textEffects: 'trecho(s) de texto com deslocamento de linha de base, giro de letra ou tachado foram simplificados',
  mixedParagraph: 'texto(s) de parágrafo com estilos misturados ficaram com o estilo do primeiro trecho',
  paraFeatures: 'texto(s) com colunas, marcadores, justificação ou alinhamento vertical foram simplificados',
  emptyText: 'texto(s) vazio(s) foram ignorados',
  missingImage: 'bitmap(s) sem imagem legível ficaram de fora',
  clipFrame: 'PowerClip(s) com quadro de texto ou bitmap ficaram sem o recorte',
  groupEffects: 'transparência(s) ou efeito(s) aplicados a grupos foram passados aos objetos do grupo',
  innerShadow: 'sombra(s) interna(s) não foram importadas (o GFX ainda não tem esse efeito)',
  envelope: 'envelope(s) de texto ou imagem não foram aplicados (o objeto aparece sem a deformação, como no TraceDraw)',
  effect: 'efeito(s) desconhecido(s) do arquivo não foram aplicados',
  transparencyPattern: 'transparência(s) com bitmap viraram máscara de camada aproximada (um ladrilho só)',
  transparencyOther: 'transparência(s) de tipo desconhecido viraram transparência uniforme de 50%',
  blend: 'modo(s) de mesclagem sem equivalente ficaram Normal',
  shadow: 'sombra(s) projetada(s) foram aproximadas',
  unknownShape: 'objeto(s) de tipo desconhecido não foram importados',
  badGeometry: 'objeto(s) com geometria inválida ou fora dos limites (±200 m) não foram importados',
  bigPath: 'caminho(s) com mais de 10.000 nós foram divididos em partes agrupadas',
  deepGroup: 'grupo(s) com mais de 30 níveis foram achatados',
  master: 'objeto(s) da página mestra foram copiados em cada página',
  pageLimit: 'objeto(s) além do limite de 10.000 por página ficaram de fora',
  layerLimit: 'camada(s) além do limite de 200 foram juntadas à última',
  guides: 'linha(s)-guia não foram importadas',
};

/** Peso e itálico pelo nome do estilo no fim da família (ex.: "Montserrat ExtraBold Italic" → Montserrat, 800, itálico). */
const WEIGHTS: [RegExp, number][] = [[/^(thin|hairline)$/i, 100], [/^(extra|ultra)-?light$/i, 200], [/^light$/i, 300], [/^(regular|normal|book|roman)$/i, 400], [/^medium$/i, 500], [/^(semi|demi)-?bold$/i, 600], [/^bold$/i, 700], [/^(extra|ultra)-?bold$/i, 800], [/^(black|heavy)$/i, 900]];
/** Famílias do Windows cujo nome termina numa palavra de peso, mas que são famílias próprias. */
const WHOLE_FAMILIES = new Set(['arial black', 'segoe ui black', 'segoe ui light', 'segoe ui semibold', 'segoe ui semilight', 'franklin gothic medium', 'franklin gothic book', 'franklin gothic demi', 'franklin gothic heavy', 'bahnschrift light', 'bahnschrift semibold']);
export function splitFontStyle(name: string, installed?: Set<string>): { family: string; weight?: number; italic: boolean } {
  const full = name.trim().replace(/\s+/g, ' ');
  const words = full.split(' ');
  let weight: number | undefined, italic = false;
  while (words.length > 1) {
    const last = words.at(-1)!;
    if (/^(italic|oblique)$/i.test(last)) { italic = true; words.pop(); continue; }
    const w = WEIGHTS.find(([re]) => re.test(last));
    if (w && weight === undefined) { weight = w[1]; words.pop(); continue; }
    // "Extra Bold" / "Semi Bold" escritos separados.
    if (/^(bold|light)$/i.test(last) && words.length > 2 && /^(extra|ultra|semi|demi)$/i.test(words.at(-2)!) && weight === undefined) { weight = WEIGHTS.find(([re]) => re.test(words.at(-2)! + last))![1]; words.splice(-2); continue; }
    break;
  }
  const family = words.join(' ');
  const has = (f: string) => !!installed && [...installed].some(i => i.toLowerCase() === f.toLowerCase());
  // A família inteira existe (e a base não): o nome não traz estilo, é o nome da fonte.
  if (family === full || WHOLE_FAMILIES.has(full.toLowerCase()) || (installed && has(full) && !has(family))) return { family: full, italic: false };
  return { family, ...(weight !== undefined ? { weight } : {}), italic };
}

const hex2 = (v: number) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
type Color = { hex: string; cmyk?: [number, number, number, number] };
/** Cor do .tdraw (rgb/cmyk/gray com canais 0–1). CMYK guarda o valor exato (sai assim no PDF/EPS). */
export function tdrawColor(value: unknown): Color | null {
  const c = obj(value), model = str(c.model);
  const cmyk = (): Color => { const v = [c.c, c.m, c.y, c.k].map(x => round(clamp(num(x), 0, 1) * 100, 10)) as [number, number, number, number]; return { hex: cmykToHex(...v), cmyk: v }; };
  if (model === 'cmyk') return cmyk();
  if (model === 'rgb') return { hex: '#' + hex2(num(c.r)) + hex2(num(c.g)) + hex2(num(c.b)) };
  if (model === 'gray') { const v = num(c.v, num(c.g)); return { hex: '#' + hex2(v).repeat(3) }; }
  if (typeof c.r === 'number') return { hex: '#' + hex2(num(c.r)) + hex2(num(c.g)) + hex2(num(c.b)) };
  if (typeof c.c === 'number' && typeof c.k === 'number') return cmyk();
  if (typeof c.v === 'number') return { hex: '#' + hex2(c.v).repeat(3) };
  return null;
}
const BLENDS: Record<string, BlendMode> = { normal: 'normal', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity', add: 'add', subtract: 'minus', color_dodge: 'colorDodge', colordodge: 'colorDodge', color_burn: 'colorBurn', colorburn: 'colorBurn', soft_light: 'softLight', softlight: 'softLight', hard_light: 'hardLight', hardlight: 'hardLight' };

/** Traduz os avisos do tracedraw-cli (em inglês) para o usuário. */
export function translateCliWarnings(lines: string[]): string[] {
  const out: string[] = []; let unknown = 0;
  const rules: [RegExp, (m: RegExpMatchArray) => string][] = [
    [/envelope of a text or picture is not applied/i, () => 'Um envelope de texto ou imagem não foi aplicado (o objeto aparece sem a deformação).'],
    [/distortion of a text or picture is not applied/i, () => 'Uma distorção de texto ou imagem não foi aplicada.'],
    [/bitmap effect.*not read/i, () => 'Efeitos de bitmap (filtros do CorelDRAW) deste arquivo não foram lidos.'],
    [/(\d+) spot colou?r\(s\)/i, m => `${m[1]} cor(es) especial(is) de biblioteca aparecem só pelo número (sem o nome da cor).`],
    [/(\d+) object\(s\) skipped/i, m => `${m[1]} objeto(s) não puderam ser lidos pelo conversor.`],
    [/not modell?ed/i, () => 'Algum tipo de objeto do arquivo ainda não é lido pelo conversor.'],
    [/fountain fill could not be read/i, () => 'Um degradê não pôde ser lido (o objeto ficou sem preenchimento).'],
    [/mesh fill could not be read/i, () => 'Um preenchimento de malha não pôde ser lido (ficou cor sólida).'],
    [/image whose pixels could not be read|image placement could not be read/i, () => 'Uma imagem ilegível ficou de fora.'],
    [/lenses are not read/i, () => 'Lentes do CorelDRAW ainda não são lidas.'],
    [/clipping regions are not applied/i, () => 'Regiões de recorte do arquivo não foram aplicadas.'],
    [/merged as normal/i, () => 'Um modo de mesclagem não foi lido (ficou Normal).'],
    [/drop shadow whose object was not found|blend without both end objects/i, () => 'Uma sombra ou mistura sem o objeto de origem ficou de fora.'],
    [/group nesting deeper/i, () => 'Grupos com mais de 64 níveis: os objetos mais internos foram ignorados.'],
    [/unreadable outline/i, () => 'Um contorno ilegível foi desenhado sem ponta de seta.'],
    [/(?:font|typeface)[^"']*["']([^"']{1,80})["']/i, m => `Fonte "${m[1]}" não encontrada ou substituída.`],
    [/font faces left out|not installed/i, () => 'Algumas fontes do arquivo não estão instaladas e foram substituídas.'],
  ];
  for (const raw of lines) {
    const line = raw.replace(/^\s*warning:\s*/i, '').trim();
    if (!line) continue;
    const rule = rules.find(([re]) => re.test(line));
    if (!rule) { unknown++; continue; }
    const text = rule[1](line.match(rule[0])!);
    if (!out.includes(text)) out.push(text);
  }
  if (unknown) out.push(`${unknown} outro(s) aviso(s) técnico(s) do conversor.`);
  return out;
}

interface Ctx { m: Matrix; depth: number }
interface Box { x0: number; y0: number; x1: number; y1: number }
/** Abre o JSON do .tdraw (texto ou já interpretado) e devolve as páginas com objetos do GFX. */
export function importTdraw(source: string | unknown, options: TdrawOptions = {}): TdrawImport {
  const data = obj(typeof source === 'string' ? JSON.parse(source) : source);
  if (!Array.isArray(data.pages)) throw new Error('O arquivo convertido não tem páginas.');
  const uuid = options.uuid ?? (() => crypto.randomUUID()), measure = options.measure ?? approximateMeasure;
  const counts = new Map<string, number>(), count = (key: string, n = 1) => counts.set(key, (counts.get(key) ?? 0) + n);
  const blobs = list(data.blobs).map(str), fillOpen = obj(data.metadata).fill_open_curves === true;
  const blob = (ref: unknown) => { const m = str(ref).match(/^blob:(\d+)$/); return m ? blobs[Number(m[1])] : undefined; };
  const imageUrl = (ref: unknown) => { const b = blob(ref)?.replace(/\s+/g, ''); if (!b || !/^[A-Za-z0-9+/]+=*$/.test(b)) return undefined; return `data:image/${b.startsWith('/9j/') ? 'jpeg' : b.startsWith('R0lGOD') ? 'gif' : b.startsWith('UklGR') ? 'webp' : 'png'};base64,${b}`; };
  const fonts: TdrawFont[] = list(data.fonts).map(obj).map(f => ({ family: str(f.family), data: blob(f.data) ?? '' })).filter(f => f.family && f.data);
  const installed = options.installedFonts ?? new Set(fonts.map(f => f.family));

  // ---- Geometria ----
  const apply = (m: Matrix, p: Point) => transformPoint(m, p);
  const flipLocal: Matrix = [1 / K, 0, 0, -1 / K, 0, 0];
  const point = (v: unknown): Point => { const p = obj(v); return { x: num(p.x), y: num(p.y) }; };
  const inRange = (...values: number[]) => values.every(v => Number.isFinite(v) && Math.abs(v) <= MAX_SIZE);
  /** Comandos M/L/C/Z (quadráticas viram cúbicas) no espaço local do objeto, em mm. */
  function pathCommands(raw: unknown, closed: boolean): PathCommand[] {
    const out: PathCommand[] = []; let cur: Point = { x: 0, y: 0 }, start = cur;
    for (const item of list(raw)) {
      if (item === 'ClosePath' || item === 'Close') { out.push({ type: 'Z' }); cur = start; continue; }
      const e = obj(item), key = Object.keys(e)[0], v = e[key];
      if (key === 'MoveTo') { cur = start = point(v); out.push({ type: 'M', ...cur }); }
      else if (key === 'LineTo') { cur = point(v); out.push({ type: 'L', ...cur }); }
      else if (key === 'CurveTo' || key === 'CubicTo') { const [a, b, c] = list(v).map(point); if (!c) continue; out.push({ type: 'C', x1: a.x, y1: a.y, x2: b.x, y2: b.y, x: c.x, y: c.y }); cur = c; }
      else if (/^Quad/i.test(key)) { const [q, c] = list(v).map(point); if (!c) continue; out.push({ type: 'C', x1: cur.x + 2 / 3 * (q.x - cur.x), y1: cur.y + 2 / 3 * (q.y - cur.y), x2: c.x + 2 / 3 * (q.x - c.x), y2: c.y + 2 / 3 * (q.y - c.y), x: c.x, y: c.y }); cur = c; }
    }
    if (closed && out.length && out.at(-1)!.type !== 'Z') out.push({ type: 'Z' });
    return out;
  }
  const boxOf = (commands: PathCommand[]): Box => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of commands) if (c.type !== 'Z') for (const p of c.type === 'C' ? [c, { x: c.x1, y: c.y1 }, { x: c.x2, y: c.y2 }] : [c]) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1 };
  };
  const rectOf = (v: unknown): Box => { const r = obj(v), xs = [num(r.x0), num(r.x1)], ys = [num(r.y0), num(r.y1)]; return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }; };
  /** Objeto nativo (retângulo, elipse, bitmap) com a caixa local em mm; matriz simples vira caixa no documento. */
  function native(type: 'rectangle' | 'ellipse' | 'image', box: Box, W: Matrix, extra: Partial<VectorObject> = {}, radii?: [number, number, number, number]): VectorObject | null {
    const w = (box.x1 - box.x0) * K, h = (box.y1 - box.y0) * K;
    if (!(w > 1e-6 && h > 1e-6)) return null;
    const M = multiply(W, flipLocal), local = { x: box.x0 * K, y: -box.y1 * K, width: w, height: h };
    const [a, b, c, d, e, f] = M;
    const simple = Math.abs(b) < 1e-9 && Math.abs(c) < 1e-9 && a > 0 && d > 0;
    const geometry = simple ? { x: a * local.x + e, y: d * local.y + f, width: a * w, height: d * h } : local;
    if (!inRange(geometry.x, geometry.y, geometry.width, geometry.height, geometry.x + geometry.width, geometry.y + geometry.height) || M.some((v, i) => !Number.isFinite(v) || Math.abs(v) > (i < 4 ? 1e6 : 1e9)) || Math.abs(a * d - b * c) < 1e-12) { count('badGeometry'); return null; }
    const o: VectorObject = { id: uuid(), type, name: type === 'rectangle' ? 'Retângulo' : type === 'ellipse' ? 'Elipse' : 'Bitmap', ...geometry, width: Math.max(1, geometry.width), height: Math.max(1, geometry.height), fill: 'none', ...extra };
    if (radii && radii.some(r => r > 0)) { const s = simple ? Math.sqrt(a * d) : 1, r = radii.map(v => clamp(v * K * s, 0, Math.min(o.width, o.height) / 2)) as [number, number, number, number]; if (r.every(v => Math.abs(v - r[0]) < 1e-6)) o.cornerRadius = r[0]; else o.cornerRadii = r; }
    if (!simple) o.transform = [...M] as Matrix;
    return o;
  }
  /** Caminho no documento: contornos fechados juntos (até 9.990 comandos por objeto), abertos separados. */
  function pathObjects(local: PathCommand[], W: Matrix, closedHint: boolean): { objects: VectorObject[]; open: boolean[] } {
    const world = mapCommands(local, p => apply(W, p));
    const { closed, open } = validContours(world), out: VectorObject[] = [], isOpen: boolean[] = [];
    if (!closed.length && !open.length) return { objects: [], open: [] };
    const make = (commands: PathCommand[], o: boolean) => {
      try {
        const g = normalizeCommands(commands);
        if (!inRange(g.x, g.y, g.width, g.height, g.x + g.width, g.y + g.height)) { count('badGeometry'); return; }
        out.push({ id: uuid(), type: 'path', name: 'Curva', x: g.x, y: g.y, width: g.width, height: g.height, pathSize: g.pathSize, commands: g.commands, fill: 'none' }); isOpen.push(o);
      } catch { count('badGeometry'); }
    };
    let chunk: PathCommand[] = [], split = false;
    for (const contour of closed) { if (contour.length > 9990) { split = true; for (let i = 0; i < contour.length - 1; i += 9000) make(contour.slice(i, i + 9001).map((c, j) => j === 0 && c.type !== 'M' ? { type: 'M' as const, x: (c as Point).x, y: (c as Point).y } : c).filter(c => c.type !== 'Z'), true); continue; } if (chunk.length + contour.length > 9990) { make(chunk, false); chunk = []; split = true; } chunk.push(...contour); }
    if (chunk.length) make(chunk, false);
    for (const contour of open) { if (contour.length > 9990) { split = true; for (let i = 0; i < contour.length - 1; i += 9000) make(contour.slice(i, i + 9001).map((c, j) => j === 0 && c.type !== 'M' ? { type: 'M' as const, x: (c as Point).x, y: (c as Point).y } : c), true); } else make(contour, !closedHint); }
    if (split) count('bigPath');
    return { objects: out, open: isOpen };
  }

  // ---- Pintura ----
  /** Ponto do degradê: (u, v) de −1 a 1 na caixa local (y para cima), levado ao documento. */
  const gradientAt = (box: Box, W: Matrix, u: number, v: number) => apply(W, { x: (box.x0 + box.x1) / 2 + u * Math.max(box.x1 - box.x0, 1e-6) / 2, y: (box.y0 + box.y1) / 2 + v * Math.max(box.y1 - box.y0, 1e-6) / 2 });
  /** Pontos inicial e final do degradê (linear: eixo; elíptico: centro e borda) em frações da caixa do objeto. */
  function gradientGeometry(f: J, o: VectorObject, box: Box, W: Matrix): { type: 'linear' | 'radial'; x1: number; y1: number; x2: number; y2: number } {
    const kind = str(f.kind) || 'linear', radial = /radial|ellip|circ|square/i.test(kind);
    if (!/^(linear|radial|elliptical|circular)$/i.test(kind)) count('fountainKind');
    const handles = obj(f.handles), frac = (p: Point) => { const r = gradientFraction(o, p); return { x: clamp(round(r.x), -100, 100), y: clamp(round(r.y), -100, 100) }; };
    let start: Point, end: Point;
    if (f.handles) { const s = point(handles.start), e = point(handles.end); start = gradientAt(box, W, s.x, s.y); end = gradientAt(box, W, e.x, e.y); }
    else if (radial) {
      const off = point(f.offset), w = Math.max(box.x1 - box.x0, 1e-6), h = Math.max(box.y1 - box.y0, 1e-6), r = Math.max(w, h) / Math.SQRT2;
      start = gradientAt(box, W, off.x, off.y); end = gradientAt(box, W, off.x + 2 * r / w, off.y);
    } else { const a = num(f.angle) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); start = gradientAt(box, W, -c, -s); end = gradientAt(box, W, c, s); }
    const p1 = frac(start), p2 = frac(end);
    return { type: radial ? 'radial' : 'linear', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
  }
  function applyFill(o: VectorObject, raw: unknown, box: Box, W: Matrix, images: Set<string>): void {
    const f = obj(raw), kind = str(f.fill);
    if (!kind || kind === 'none') return;
    if (kind === 'solid') { const c = tdrawColor(f); if (!c) { count('unknownColor'); o.fill = '#000000'; return; } o.fill = c.hex; if (c.cmyk) o.fillCmyk = c.cmyk; return; }
    if (kind === 'fountain') {
      const stops = list(f.stops).map(obj).map(s => ({ offset: clamp(num(s.pos), 0, 1), color: tdrawColor(s.color)?.hex ?? '#000000' })).sort((a, b) => a.offset - b.offset).slice(0, 64);
      if (stops.length < 2) { count('fountainStops'); o.fill = stops[0]?.color ?? '#000000'; return; }
      const g: FillGradient = { ...gradientGeometry(f, o, box, W), stops };
      o.fill = stops[0].color; o.fillGradient = g; return;
    }
    if (kind === 'pattern' && o.type !== 'image') {
      const src = imageUrl(f.png);
      if (src && str(f.pattern) === 'bitmap') { const size = clamp(num(f.size_mm, 20) * K, 1, 5000); o.fill = '#ffffff'; o.fillPattern = { kind: 'bitmap', src, size }; images.add(src); return; }
    }
    count('pattern');
    const c = tdrawColor(f.color) ?? tdrawColor(f.foreground) ?? tdrawColor(f.back) ?? tdrawColor(f);
    o.fill = c?.hex ?? '#808080';
  }
  function applyStroke(o: VectorObject, raw: unknown, W: Matrix): void {
    const st = obj(raw);
    if (!raw || !Object.keys(st).length) return;
    const c = tdrawColor(st.color), scale = Math.sqrt(Math.abs(W[0] * W[3] - W[1] * W[2])) / K;
    const width = num(st.width) * K * (st.scale_with_object === true ? scale : 1);
    if (!c || !(width > 0)) return;
    o.stroke = c.hex; o.strokeWidth = clamp(round(width), 0, 1000);
    if (c.cmyk) o.strokeCmyk = c.cmyk;
    const cap = str(st.cap), join = str(st.join);
    if (cap === 'round' || cap === 'square') o.strokeCap = cap; else if (/proj/i.test(cap)) o.strokeCap = 'square';
    if (join === 'round' || join === 'bevel') o.strokeJoin = join;
    const miter = num(st.miter_limit);
    if (miter > 0 && miter < 180) { const ratio = 1 / Math.sin(miter * Math.PI / 360); if (Math.abs(ratio - 4) > 0.01) o.strokeMiter = clamp(round(ratio, 100), 1, 100); }
    const dash = list(st.dash).map(v => num(v, -1)).filter(v => v >= 0).slice(0, 16);
    if (dash.length && dash.some(v => v > 0)) o.strokeDash = dash.map(v => clamp(round(v), 0, 1000));
    if (st.behind_fill === true) o.strokeBehind = true;
    if (st.scale_with_object === true) o.strokeScale = true;
    for (const [key, target] of [['start_arrow', 'arrowStart'], ['end_arrow', 'arrowEnd']] as const) { const a = st[key]; if (a && a !== 'none') { o[target] = 'triangle'; count('arrow'); } }
  }
  /** Transparência, mesclagem e sombra do objeto (efeitos do .tdraw). */
  function applyEffects(o: VectorObject, s: J, box: Box, W: Matrix, images: Set<string>, inherited: number): void {
    const opacity = clamp(num(s.opacity, 1), 0, 1) * inherited;
    if (opacity < 0.999) o.opacity = round(opacity);
    for (const e of list(s.effects).map(obj)) {
      const effect = str(e.effect);
      if (effect === 'transparency') {
        const blend = str(e.merge).toLowerCase().replace(/\s+/g, '_');
        if (blend && blend !== 'normal') { const mode = BLENDS[blend]; if (mode) o.blendMode = mode; else count('blend'); }
        const mask = obj(e.mask), fill = str(mask.fill);
        if (fill === 'fountain') {
          const stops = list(mask.stops).map(obj).sort((a, b) => num(a.pos) - num(b.pos));
          const level = (s?: J) => { const c = obj(s?.color); return clamp(num(c.v, typeof c.r === 'number' ? (num(c.r) + num(c.g) + num(c.b)) / 3 : 1), 0, 1); };
          const g = gradientGeometry(mask, o, box, W), from = (1 - level(stops[0]) * opacity) * 100, to = (1 - level(stops.at(-1)) * opacity) * 100;
          const t: TransparencyGradient = { ...g, from: clamp(round(from, 10), 0, 100), to: clamp(round(to, 10), 0, 100) };
          o.transparencyGradient = t; delete o.opacity;
        } else if (fill === 'solid' || fill === 'uniform') { const c = obj(mask.color ?? mask), v = clamp(num(c.v, 1), 0, 1); if (v * opacity < 0.999) o.opacity = round(v * opacity); }
        else if (fill === 'pattern' && imageUrl(mask.png)) { patternMask(o, mask, W, images); count('transparencyPattern'); }
        else { o.opacity = round(0.5 * opacity); count('transparencyOther'); }
      } else if (effect === 'innershadow') count('innerShadow');
      else if (effect === 'envelope') count('envelope');
      else if (effect) count('effect');
    }
    const sh = obj(s.shadow);
    if (s.shadow && Object.keys(sh).length) {
      const off = point(sh.offset), c = tdrawColor(sh.color);
      o.shadow = { x: clamp(round(off.x * K), -5000, 5000), y: clamp(round(-off.y * K), -5000, 5000), blur: clamp(round(num(sh.blur, 2) * K), 0, 500), color: c?.hex ?? '#000000', opacity: clamp(num(sh.opacity, 0.5), 0, 1) };
      count('shadow');
    }
  }
  /** Transparência com bitmap: um ladrilho (tamanho `size_mm`, posição na página) vira máscara de camada do objeto. */
  function patternMask(o: VectorObject, mask: J, W: Matrix, images: Set<string>) {
    const src = imageUrl(mask.png)!, wpx = Math.max(1, num(mask.width_px, 1)), hpx = Math.max(1, num(mask.height_px, 1));
    const tw = Math.max(0.01, num(mask.size_mm, 10)), th = tw * hpx / wpx, place = obj(mask.placement), ox = num(place.offset_x), oy = num(place.offset_y);
    // Ladrilho que contém o centro do objeto (em mm da página, y para cima), levado à caixa local do objeto.
    const m = o.transform ?? [1, 0, 0, 1, 0, 0], cx = o.x + o.width / 2, cy = o.y + o.height / 2, world = apply(m, { x: cx, y: cy });
    const page = apply(pageInverse, world), ix = Math.floor((page.x - ox) / tw), iy = Math.floor((page.y - oy) / th);
    const corner = (x: number, y: number) => { const w = apply(pageMatrix, { x: ox + x * tw, y: oy + y * th }), d = m[0] * m[3] - m[1] * m[2]; return { x: (m[3] * (w.x - m[4]) - m[2] * (w.y - m[5])) / d, y: (-m[1] * (w.x - m[4]) + m[0] * (w.y - m[5])) / d }; };
    const a = corner(ix, iy + 1), b = corner(ix + 1, iy);
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), width = Math.abs(b.x - a.x), height = Math.abs(b.y - a.y);
    if (!(width > 0.01 && height > 0.01) || !inRange(x, y, width, height)) return;
    o.mask = { src, x, y, width, height };
    images.add(src);
    void W;
  }

  // ---- Texto ----
  type Look = { family: string; weight?: number; italic: boolean; size: number; underline: boolean; color: Color; tracking: number };
  const textFont = (look: Look, px = look.size * PT) => `${look.italic ? 'italic ' : ''}${look.weight ?? 400} ${px}px "${look.family}", sans-serif`;
  const lookKey = (l: Look) => [l.family, l.weight ?? '', l.italic, round(l.size, 100), l.underline, l.color.hex, round(l.tracking, 100)].join('|');
  function lookOf(sp: J, shapeColor: Color): Look {
    const split = splitFontStyle(str(sp.font_family) || 'Arial', installed);
    let weight = split.weight;
    if (sp.bold === true && (weight ?? 400) < 700) weight = 700;
    const family = FONT_FAMILY.test(split.family) ? split.family : 'Arial';
    if (num(sp.baseline_shift_pt) || num(sp.angle_deg) || sp.strikethrough === true) count('textEffects');
    return { family, ...(weight !== undefined && weight !== 400 ? { weight } : {}), italic: split.italic || sp.italic === true, size: clamp(num(sp.size_pt, 12), 0.01, 100000), underline: sp.underline === true, color: sp.fill && str(obj(sp.fill).fill) === 'solid' ? tdrawColor(sp.fill) ?? shapeColor : shapeColor, tracking: num(sp.tracking_pct) };
  }
  /** Objeto de texto em coordenadas locais (px, linha de base em y = 0 quando artístico). */
  function textObject(content: string, look: Look, lineSpacing: number, align: 'left' | 'center' | 'right', frame?: { x: number; y: number; width: number; height: number }, charSpacing = 0): VectorObject {
    const px = look.size * PT, spaceWidth = measure(' ', textFont(look)) || px * 0.25;
    const letterSpacing = clamp(round(look.tracking / 100 * px / spaceWidth * 100 + charSpacing, 100), -100, 2000);
    const base: VectorObject = { id: uuid(), type: 'text', name: 'Texto', x: frame?.x ?? 0, y: frame?.y ?? -px * 0.9, width: frame?.width ?? 1, height: frame?.height ?? 1, fill: look.color.hex, ...(look.color.cmyk ? { fillCmyk: look.color.cmyk } : {}), text: content, fontFamily: look.family, fontSize: look.size,
      ...((look.weight ?? 400) >= 600 ? { bold: true } : {}), ...(look.weight !== undefined && look.weight !== 700 ? { fontWeight: look.weight } : {}), ...(look.italic ? { italic: true } : {}), ...(look.underline ? { underline: true } : {}), ...(align !== 'left' ? { textAlign: align } : {}), ...(Math.abs(lineSpacing - 1.2) > 1e-6 ? { lineSpacing } : {}), ...(letterSpacing ? { letterSpacing } : {}), ...(frame ? { paragraph: true } : {}) };
    const o = updateText({ ...base, fontSize: look.size }, {}, measure);
    if (frame) return { ...o, x: frame.x, y: frame.y, width: frame.width, height: frame.height };
    return { ...o, x: align === 'center' ? -o.width / 2 : align === 'right' ? -o.width : 0, y: -px * 0.9 };
  }
  /** Leva o texto local ao documento: escala uniforme vira tamanho de fonte; giro/espelho/escala desigual ficam na matriz. */
  function placeText(o: VectorObject, M: Matrix): VectorObject | null {
    const [a, b, c, d, e, f] = M, uniform = Math.abs(b) < 1e-9 && Math.abs(c) < 1e-9 && a > 0 && Math.abs(a - d) < 1e-9 * Math.max(1, a);
    if (uniform && o.fontSize! * a >= 1 && o.fontSize! * a <= 3000) return check({ ...o, fontSize: o.fontSize! * a, x: a * o.x + e, y: a * o.y + f, width: Math.max(1, o.width * a), height: Math.max(1, o.height * a) });
    // Tamanho fora de 1–3000 pt: a diferença passa para a matriz.
    let local = o, matrix = M;
    const size = o.fontSize!;
    if (size < 1 || size > 3000) { const k = (size < 1 ? 12 : 1000) / size; local = { ...o, fontSize: size * k, x: o.x * k, y: o.y * k, width: Math.max(1, o.width * k), height: Math.max(1, o.height * k) }; matrix = multiply(M, [1 / k, 0, 0, 1 / k, 0, 0]); }
    if (Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) < 1e-12 || matrix.some(v => !Number.isFinite(v))) { count('badGeometry'); return null; }
    return check({ ...local, transform: [...matrix] as Matrix });
  }
  const check = (o: VectorObject) => inRange(o.x, o.y, o.width, o.height, o.x + o.width, o.y + o.height) ? o : (count('badGeometry'), null);
  function textObjects(s: J, k: J, W: Matrix): VectorObject[] {
    const shapeColor = (str(obj(s.fill).fill) === 'solid' ? tdrawColor(s.fill) : null) ?? { hex: str(obj(s.fill).fill) === 'none' ? 'none' : '#000000' };
    const runs = list(k.spans).map(obj).map(sp => ({ text: str(sp.text).replace(/\r\n?/g, '\n').replace(/\u2028|\u2029/g, '\n'), look: lookOf(sp, shapeColor) })).filter(r => r.text);
    if (!runs.some(r => r.text.trim())) { count('emptyText'); return []; }
    const para = obj(k.para), unit = str(para.leading_unit), pct = num(para.leading_pct, 100);
    const lineSpacing = clamp(round(/point|size/i.test(unit) && !/char/i.test(unit) ? pct / 100 : 1.2 * pct / 100, 10000), 0.1, 10);
    const rawAlign = str(k.align), align = rawAlign === 'center' || rawAlign === 'right' ? rawAlign : 'left';
    if ((rawAlign && !['left', 'center', 'right', 'none'].includes(rawAlign)) || num(para.columns, 1) > 1 || para.bullets === true || (k.frame && str(para.vertical_align) && str(para.vertical_align) !== 'top')) count('paraFeatures');
    if (k.on_path) count('textPath');
    const M = multiply(W, flipLocal), charSpacing = num(para.char_spacing_pct);
    const frameRaw = obj(k.frame);
    if (k.frame && num(frameRaw.width) > 0 && num(frameRaw.height) > 0) {
      const origin = point(k.origin), fw = num(frameRaw.width), fh = num(frameRaw.height);
      if (runs.some(r => lookKey(r.look) !== lookKey(runs[0].look))) count('mixedParagraph');
      const o = textObject(runs.map(r => r.text).join('').replace(/\n+$/, ''), runs[0].look, lineSpacing, align, { x: origin.x * K, y: -(origin.y + fh) * K, width: fw * K, height: fh * K }, charSpacing);
      const placed = placeText(o, M); return placed ? [placed] : [];
    }
    // Texto artístico: linhas separadas por "\n"; trechos de estilos diferentes viram textos agrupados.
    type Seg = { text: string; look: Look };
    const lines: Seg[][] = [[]];
    for (const run of runs) run.text.split('\n').forEach((part, i) => { if (i) lines.push([]); if (part) lines.at(-1)!.push({ text: part, look: run.look }); });
    for (const line of lines) { const last = line.at(-1); if (last) { last.text = last.text.replace(/\s+$/, ''); if (!last.text) line.pop(); } }
    while (lines.length > 1 && !lines.at(-1)!.length) lines.pop();
    const segs = lines.flat();
    let made: VectorObject[];
    if (segs.every(seg => lookKey(seg.look) === lookKey(segs[0].look))) made = [textObject(lines.map(line => line.map(seg => seg.text).join('')).join('\n'), segs[0].look, lineSpacing, align, undefined, charSpacing)];
    else {
      const lineHeight = segs[0].look.size * PT * lineSpacing;
      made = lines.flatMap((line, i) => {
        const pieces = line.map(seg => textObject(seg.text, seg.look, lineSpacing, 'left', undefined, charSpacing));
        const width = pieces.reduce((sum, o) => sum + o.width, 0);
        let at = align === 'center' ? -width / 2 : align === 'right' ? -width : 0;
        return pieces.map((o, j) => { const px = line[j].look.size * PT, placed = { ...o, x: at, y: i * lineHeight - px * 0.9 }; at += o.width; return placed; });
      });
    }
    const placed = made.map(o => placeText(o, M)).filter((o): o is VectorObject => !!o && !!o.text?.trim());
    if (placed.length > 1) { const group = uuid(); return placed.map(o => ({ ...o, groupPath: [group] })); }
    return placed;
  }

  // ---- Objetos ----
  const identityish = (m: Matrix) => m.every((v, i) => Math.abs(v - [1, 0, 0, 1, 0, 0][i]) < 1e-12);
  const matrixOfShape = (s: J): Matrix => { const t = list(s.transform).map(v => num(v, NaN)); return t.length === 6 && t.every(Number.isFinite) ? t as Matrix : [1, 0, 0, 1, 0, 0]; };
  /** Unidade de agrupamento: o grupo de fora, o quadro raiz do PowerClip ou o próprio objeto. */
  const unitOf = (objects: VectorObject[], o: VectorObject) => { let cur = o; for (let i = 0; i < 40 && cur.clipParent; i++) { const p = objects.find(x => x.id === cur.clipParent); if (!p) break; cur = p; } return cur.groupPath?.[0] ?? cur.id; };
  function group(objects: VectorObject[]): VectorObject[] {
    if (new Set(objects.map(o => unitOf(objects, o))).size < 2) return objects;
    if (objects.some(o => (o.groupPath?.length ?? 0) >= 30)) { count('deepGroup'); return objects; }
    const id = uuid();
    return objects.map(o => ({ ...o, groupPath: [id, ...(o.groupPath ?? [])] }));
  }
  let pageMatrix: Matrix = [K, 0, 0, -K, 0, 0], pageInverse: Matrix = [1 / K, 0, 0, -1 / K, 0, 0];
  function shape(raw: unknown, ctx: Ctx, images: Set<string>, inheritedOpacity = 1): VectorObject[] {
    const s = obj(raw), k = obj(s.kind), type = str(k.type), W = multiply(ctx.m, matrixOfShape(s));
    if (ctx.depth > 64) { count('deepGroup'); return []; }
    let objects: VectorObject[] = [];
    const finish = (o: VectorObject, box: Box) => { applyFill(o, s.fill, box, W, images); applyStroke(o, s.stroke, W); applyEffects(o, s, box, W, images, inheritedOpacity); if (s.visible === false) o.hidden = true; if (s.locked === true) o.locked = true; const name = str(s.name).trim(); if (name) o.name = name.slice(0, 256); return o; };
    if (type === 'group' || type === 'clipframe' || (!type && Array.isArray(k.children))) {
      const groupOpacity = clamp(num(s.opacity, 1), 0, 1);
      if (groupOpacity < 0.999 || list(s.effects).length) count('groupEffects');
      const child: Ctx = { m: W, depth: ctx.depth + 1 }, opacity = inheritedOpacity * groupOpacity;
      if (type === 'clipframe') {
        const frame = shape(k.frame, child, images, opacity), contents = list(k.contents).flatMap(c => shape(c, child, images, opacity));
        const usable = frame.length === 1 && frame[0].type !== 'text' && frame[0].type !== 'image' && !frame[0].groupPath;
        if (!usable) { if (contents.length) count('clipFrame'); objects = [...frame, ...contents]; }
        else { const f = { ...frame[0], name: frame[0].name === 'Curva' || frame[0].name === 'Retângulo' || frame[0].name === 'Elipse' ? 'Quadro PowerClip' : frame[0].name }; objects = [f, ...contents.map(o => o.clipParent ? o : { ...o, clipParent: f.id })]; }
        // O PowerClip é uma unidade: grupos internos ficam dentro dele.
        return objects;
      }
      return group(list(k.children).flatMap(c => shape(c, child, images, opacity)));
    }
    if (type === 'path' || (!type && Array.isArray(k.path))) {
      const local = pathCommands(k.path, k.closed === true);
      if (!local.length) { count('badGeometry'); return []; }
      const box = boxOf(local), made = pathObjects(local, W, k.closed === true);
      objects = made.objects.map((o, i) => { const done = finish({ ...o, ...(str(s.fill_rule).toLowerCase() === 'evenodd' ? { fillRule: 'evenodd' as const } : {}) }, box); if (made.open[i] && !fillOpen) { delete done.fillGradient; delete done.fillPattern; delete done.fillCmyk; done.fill = 'none'; } return done; });
      if (!objects.length) count('badGeometry');
      return group(objects);
    }
    if (type === 'rect' || type === 'ellipse') {
      const box = rectOf(k.rect), corners = obj(k.corners), radii = list(corners.radii).map(v => Math.max(0, num(v)));
      const r: [number, number, number, number] | undefined = type === 'rect' ? (radii.length === 4 ? [radii[0], radii[1], radii[3], radii[2]] : num(k.radius) > 0 ? [num(k.radius), num(k.radius), num(k.radius), num(k.radius)] : undefined) : undefined;
      const cornerKind = str(corners.kind), extra: Partial<VectorObject> = r && cornerKind && cornerKind !== 'round' && ['scallop', 'chamfer'].includes(cornerKind) ? { cornerType: cornerKind as CornerType } : {};
      if (type === 'ellipse' && k.arc) count('arc');
      const o = native(type === 'rect' ? 'rectangle' : 'ellipse', box, W, extra, r);
      return o ? [finish(o, box)] : [];
    }
    if (type === 'bitmap') {
      const box = rectOf(k.rect), src = imageUrl(k.png);
      if (!src) { count('missingImage'); return []; }
      const o = native('image', box, W, { src, fill: 'none' });
      if (!o) return [];
      images.add(src);
      const done = finish(o, box); delete done.fillGradient; delete done.fillPattern; delete done.fillCmyk; delete done.stroke; delete done.strokeWidth; done.fill = 'none';
      return [done];
    }
    if (type === 'text') return textObjects(s, k, W).map(o => { const box = { x0: 0, y0: 0, x1: 1, y1: 1 }; const done = { ...o }; applyStroke(done, s.stroke, W); applyEffects(done, s, box, W, images, inheritedOpacity); if (s.visible === false) done.hidden = true; if (s.locked === true) done.locked = true; return done; });
    count('unknownShape');
    return [];
  }

  // ---- Páginas e camadas ----
  const pagesRaw = list(data.pages).map(obj), wanted = new Set(options.pages ?? pagesRaw.map((_, i) => i + 1));
  const layerIds = new Map<string, Layer>(), layerOrder: Layer[] = [];
  const master = list(data.master).map(obj);
  const pages: TdrawPage[] = [];
  pagesRaw.forEach((p, index) => {
    if (!wanted.has(index + 1)) return;
    const size = obj(p.size), wmm = clamp(num(size.width, 210), 1, MAX_PAGE / K), hmm = clamp(num(size.height, 297), 1, MAX_PAGE / K);
    pageMatrix = [K, 0, 0, -K, 0, hmm * K]; pageInverse = [1 / K, 0, 0, -1 / K, 0, hmm];
    if (list(p.guides).length) count('guides', list(p.guides).length);
    const seen = new Map<string, number>(), objects: VectorObject[] = [];
    const layersHere = [...master.flatMap(m => Array.isArray(m.shapes) ? [m] : list(m.layers).map(obj)).map(l => ({ l, master: true })), ...list(p.layers).map(obj).map(l => ({ l, master: false }))];
    for (const { l, master: isMaster } of layersHere) {
      const name = (str(l.name).trim() || 'Camada').slice(0, 256), n = seen.get(name) ?? 0; seen.set(name, n + 1);
      const images = new Set<string>(), made = list(l.shapes).flatMap(s => { try { return shape(s, { m: pageMatrix, depth: 0 }, images); } catch { count('badGeometry'); return []; } });
      if (!made.length) continue;
      if (isMaster) count('master', made.length);
      const key = `${isMaster ? 'mestre:' : ''}${name}#${n}`;
      let layer = layerIds.get(key);
      if (!layer) {
        if (layerOrder.length >= 200) { layer = layerOrder.at(-1)!; count('layerLimit'); }
        else { layer = { id: uuid(), name: isMaster ? `${name} (mestre)` : name, visible: l.visible !== false, locked: l.locked === true, printable: l.printable !== false }; layerOrder.push(layer); }
        layerIds.set(key, layer);
      }
      const id = layer.id;
      objects.push(...made.map(o => ({ ...o, layer: id })));
    }
    if (objects.length > 10000) { count('pageLimit', objects.length - 10000); objects.splice(10000); }
    // Cortar no limite pode separar um PowerClip do seu quadro: o conteúdo órfão perde o recorte.
    const ids = new Set(objects.map(o => o.id));
    pages.push({ name: (str(p.name).trim() || `Página ${index + 1}`).slice(0, 256), width: wmm * K, height: hmm * K, objects: objects.map(o => o.clipParent && !ids.has(o.clipParent) ? (({ clipParent: _c, ...rest }) => rest)(o) : o) });
  });
  const warnings = [...counts].map(([key, n]) => `${n} ${MESSAGES[key] ?? key}.`);
  void identityish;
  return { pages, layers: layerOrder, warnings, fonts, pageCount: pagesRaw.length };
}
/** Família CSS do texto (para checar fontes faltando). */
export const textFamilies = (objects: VectorObject[]) => [...new Set(objects.filter(o => o.type === 'text' && o.fontFamily).map(o => o.fontFamily!))];
void cssFont;
