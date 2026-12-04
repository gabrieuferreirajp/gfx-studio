// Conversores e programas externos: Inkscape (CDR/PDF/AI/EPS), tracedraw (CDR), LibreDWG (DWG) e IA de remoção de fundo.
const { app, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

// CDR, PDF, AI e EPS são convertidos em SVG pelo Inkscape (libcdr/poppler) e importados pelo editor.
function findInkscape() {
  const roots = [process.resourcesPath && path.join(process.resourcesPath, 'inkscape'), process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Inkscape'), process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Inkscape'), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Inkscape')].filter(Boolean);
  for (const root of roots) { const exe = path.join(root, 'bin', 'inkscape.com'); if (fs.existsSync(exe)) return exe; }
  return null;
}
const EXTERNAL = ['.cdr', '.pdf', '.ai', '.eps'];
/** O que o tracedraw-cli converte em .tdraw (inclui os formatos que o Inkscape não lê). */
const TDRAW_INPUTS = [...EXTERNAL, '.plt', '.emf', '.wmf', '.psd', '.cmx', '.ps', '.prn', '.docx', '.rtf', '.txt'];
/** LibreDWG (GPL-3.0+, programa separado): dwg2dxf.exe embutido em resources/libredwg ou em vendor/libredwg no desenvolvimento. */
function findDwg2Dxf() {
  const roots = [process.resourcesPath && path.join(process.resourcesPath, 'libredwg'), path.join(__dirname, '..', 'vendor', 'libredwg')].filter(Boolean);
  for (const root of roots) { const exe = path.join(root, 'dwg2dxf.exe'); if (fs.existsSync(exe)) return exe; }
  return null;
}
/** Gerador de DWG do LibreDWG (dwgadd), na mesma pasta do dwg2dxf. */
function findDwgAdd() { const dwg2dxf = findDwg2Dxf(), exe = dwg2dxf && path.join(path.dirname(dwg2dxf), 'dwgadd.exe'); return exe && fs.existsSync(exe) ? exe : null; }
const runTool = (tool, args, ms) => new Promise(resolve => execFile(tool, args, { windowsHide: true, timeout: ms, maxBuffer: 32 * 1024 * 1024, cwd: path.dirname(tool) }, error => resolve(error)));
/** Exportar DWG: o dwgadd cria o DWG 2000; o dwg2dxf relê o arquivo para confirmar que não saiu corrompido. */
ipcMain.handle('vs:export-dwg', async (_event, request) => {
  const tool = findDwgAdd(), reader = findDwg2Dxf(), script = String(request?.script ?? '');
  if (!tool || !reader) return { ok: false, error: 'O gerador de DWG (LibreDWG) não está instalado com o GFX Studio. Use DXF.' };
  if (!script || script.length > 200 * 1024 * 1024) return { ok: false, error: 'Nada para exportar.' };
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'vectorstudio-dwgout-')), input = path.join(dir, 'desenho.add'), output = path.join(dir, 'desenho.dwg'), check = path.join(dir, 'conferencia.dxf');
  try {
    fs.writeFileSync(input, script, 'utf8');
    const error = await runTool(tool, ['-o', output, input], 180000);
    if (!fs.existsSync(output) || fs.statSync(output).size === 0) return { ok: false, error: error?.killed ? 'A geração do DWG demorou mais de 3 minutos.' : 'O LibreDWG não conseguiu gerar o DWG. Use DXF.' };
    await runTool(reader, ['-y', '-o', check, output], 180000);
    if (!fs.existsSync(check) || fs.statSync(check).size === 0) return { ok: false, error: 'O DWG gerado não passou na conferência de leitura. Use DXF.' };
    return { ok: true, dwg: new Uint8Array(fs.readFileSync(output)) };
  } catch (error) { return { ok: false, error: error.message }; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
/** Remover fundo com IA (IS-Net): a janela manda a imagem 1024×1024 normalizada e recebe a máscara. */
const backgroundAI = require('./removeBackgroundAI.cjs');
ipcMain.handle('vs:remove-bg-ai-available', () => backgroundAI.available());
ipcMain.handle('vs:remove-bg-ai', async (_event, input) => {
  try { const { mask, provider } = await backgroundAI.run(input instanceof Float32Array ? input : new Float32Array(input ?? [])); return { ok: true, mask, provider }; }
  catch (error) { return { ok: false, error: error?.message ?? 'Não foi possível rodar o modelo de IA.' }; }
});
/** Conversor de CDR (tracedraw-cli, MIT/Apache-2.0): o embutido em resources/tracedraw ou o da pasta vendor. */
function findTraceDraw() {
  const roots = [process.resourcesPath && path.join(process.resourcesPath, 'tracedraw'), path.join(__dirname, '..', 'vendor', 'tracedraw')].filter(Boolean);
  for (const root of roots) { const exe = path.join(root, 'tracedraw-cli.exe'); if (fs.existsSync(exe)) return exe; }
  return null;
}
/**
 * Abrir CDR: o tracedraw-cli gera um PDF com todas as páginas (espaços, "º" e negrito corretos); o editor então abre
 * as páginas pelo mesmo caminho do PDF. Devolve null se o conversor não existe ou falha (aí vale o Inkscape direto).
 */
async function cdrToPdf(bytes) {
  const tool = findTraceDraw();
  if (!tool) return null;
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'vectorstudio-cdr-')), input = path.join(dir, 'entrada.cdr'), output = path.join(dir, 'saida.pdf');
  try {
    fs.writeFileSync(input, bytes);
    const run = args => new Promise(resolve => execFile(tool, args, { windowsHide: true, timeout: 180000, maxBuffer: 32 * 1024 * 1024, cwd: dir }, (error, stdout) => resolve({ error, out: String(stdout ?? '') })));
    const made = await run(['convert', input, output]);
    if (made.error || !fs.existsSync(output) || fs.statSync(output).size === 0) return null;
    // Páginas com nome aparecem como "NOME: 210.0 x 297.0 mm, ..." (não só "Page N:"); na dúvida, vale a contagem do PDF.
    const info = await run(['info', input]), pages = (info.out.match(/^[^\r\n:]+: [\d.]+ x [\d.]+ mm,/gm) ?? []).length;
    const pdf = fs.readFileSync(output);
    return { bytes: new Uint8Array(pdf), pages: Math.max(1, pages, pdfPageCount(pdf)) };
  } catch { return null; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
/**
 * Abrir pelo formato do TraceDraw (.tdraw): o tracedraw-cli converte CDR/PDF/AI/EPS num JSON compactado (gzip) que guarda
 * texto editável, camadas, páginas de tamanhos diferentes, degradês e transparências. O gzip segue como está (o editor
 * descompacta); junto vão as mensagens do conversor. Devolve null se o conversor não existe ou falha (vale o caminho antigo).
 */
async function toTdraw(bytes, ext) {
  const tool = findTraceDraw();
  if (!tool || !TDRAW_INPUTS.includes(ext)) return null;
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'vectorstudio-tdraw-')), input = path.join(dir, 'entrada' + ext), output = path.join(dir, 'saida.tdraw');
  try {
    fs.writeFileSync(input, bytes);
    const made = await new Promise(resolve => execFile(tool, ['convert', input, output], { windowsHide: true, timeout: 180000, maxBuffer: 32 * 1024 * 1024, cwd: dir }, (error, stdout, stderr) => resolve({ error, log: String(stdout ?? '') + '\n' + String(stderr ?? '') })));
    if (made.error || !fs.existsSync(output) || fs.statSync(output).size === 0) return null;
    return { bytes: new Uint8Array(fs.readFileSync(output)), log: made.log.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 200) };
  } catch { return null; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
ipcMain.handle('vs:to-tdraw', async (_event, request) => { const r = await toTdraw(Buffer.from(request?.bytes ?? []), String(request?.ext ?? '').toLowerCase()); return r ? { ok: true, ...r } : { ok: false, error: 'O conversor do TraceDraw não conseguiu ler o arquivo.' }; });
ipcMain.handle('vs:cdr-to-pdf', async (_event, request) => { const r = await cdrToPdf(Buffer.from(request?.bytes ?? [])); return r ? { ok: true, ...r } : { ok: false, error: 'O conversor de CDR não conseguiu ler o arquivo.' }; });
/** Salvar como CDR: o SVG do desenho vira .cdr na versão pedida (7 a 27); o `check` do conversor relê o arquivo. */
ipcMain.handle('vs:export-cdr', async (_event, request) => {
  const tool = findTraceDraw(), svg = String(request?.svg ?? ''), version = Math.round(Number(request?.version));
  if (!tool) return { ok: false, error: 'O conversor de CDR não está instalado com o GFX Studio. Use PDF ou SVG.' };
  if (!svg || svg.length > 300 * 1024 * 1024) return { ok: false, error: 'Nada para exportar.' };
  if (!(version >= 7 && version <= 27)) return { ok: false, error: 'Versão de CDR inválida.' };
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'vectorstudio-cdr-')), input = path.join(dir, 'desenho.svg'), output = path.join(dir, 'desenho.cdr');
  try {
    fs.writeFileSync(input, svg, 'utf8');
    const run = args => new Promise(resolve => execFile(tool, args, { windowsHide: true, timeout: 180000, maxBuffer: 32 * 1024 * 1024, cwd: dir, env: { ...process.env, TRACEDRAW_CDR_VERSION: String(version) } }, (error, stdout, stderr) => resolve({ error, out: `${stdout}${stderr}` })));
    const made = await run(['convert', input, output]);
    if (!fs.existsSync(output) || fs.statSync(output).size === 0) return { ok: false, error: made.error?.killed ? 'A geração do CDR demorou mais de 3 minutos.' : 'Não foi possível gerar o CDR. Use PDF ou SVG.' };
    const check = await run(['check', output]);
    return { ok: true, cdr: new Uint8Array(fs.readFileSync(output)), note: /no findings/i.test(check.out) ? '' : check.out.trim().slice(0, 300) };
  } catch (error) { return { ok: false, error: error.message }; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
/** Converte DWG (bytes) em DXF numa pasta temporária. */
async function convertDwg(bytes) {
  const tool = findDwg2Dxf();
  if (!tool) throw new Error('O conversor de DWG (LibreDWG) não está instalado com o GFX Studio.');
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'vectorstudio-dwg-')), input = path.join(dir, 'entrada.dwg'), output = path.join(dir, 'saida.dxf');
  try {
    fs.writeFileSync(input, bytes);
    await new Promise((resolve, reject) => execFile(tool, ['-y', '-o', output, input], { windowsHide: true, timeout: 180000, maxBuffer: 32 * 1024 * 1024, cwd: path.dirname(tool) }, error => {
      if (fs.existsSync(output) && fs.statSync(output).size > 0) resolve(null); else reject(new Error(error?.killed ? 'A conversão do DWG demorou mais de 3 minutos.' : 'Não foi possível ler este DWG (versão não suportada ou arquivo danificado). No AutoCAD, salve como DXF e abra o DXF.'));
    }));
    return new Uint8Array(fs.readFileSync(output));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
/** Aquece o Inkscape (DLLs e cache de fontes) em segundo plano, para a primeira importação não demorar. */
function prewarmInkscape() {
  const inkscape = findInkscape();
  if (!inkscape) return;
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'vectorstudio-')), input = path.join(dir, 'aquecer.svg');
  fs.writeFileSync(input, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text y="9" font-family="Arial">Aa</text></svg>');
  execFile(inkscape, [input, '--export-type=svg', '--export-plain-svg', `--export-filename=${path.join(dir, 'saida.svg')}`], { windowsHide: true, timeout: 120000 }, () => fs.rmSync(dir, { recursive: true, force: true }));
}
/**
 * Número de páginas de um PDF: maior /Count das árvores de páginas, inclusive dentro de fluxos compactados
 * (PDF 1.5+ guarda os objetos em fluxos FlateDecode).
 */
function pdfPageCount(bytes) {
  const zlib = require('node:zlib'), buffer = Buffer.from(bytes), texts = [buffer.toString('latin1')];
  const raw = texts[0];
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length, end = raw.indexOf('endstream', start);
    if (end < 0 || end - start > 20 * 1024 * 1024) continue;
    try { texts.push(zlib.inflateSync(buffer.subarray(start, end)).toString('latin1')); } catch { /* não é FlateDecode */ }
  }
  let count = 0;
  for (const t of texts) for (const m of t.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) count = Math.max(count, Number(m[1] ?? m[2]));
  if (!count) count = (raw.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
  return Math.max(1, Math.min(count, 9999));
}
ipcMain.handle('vs:pdf-page-count', (_event, request) => { try { return { ok: true, pages: pdfPageCount(request?.bytes ?? new Uint8Array()) }; } catch (error) { return { ok: false, error: error.message }; } });
/**
 * Converte CDR/PDF/AI/EPS (bytes) em SVG numa pasta temporária. Em PDF, as fontes embutidas viram fontes instaladas
 * (substitute): sem isso o Inkscape transforma em contornos os textos dos PDFs que embutem a fonte (os do tracedraw 0.57).
 */
async function convertToSvg(bytes, ext, page = 1) {
  const inkscape = findInkscape();
  if (!inkscape) throw new Error('Para abrir CDR, PDF, AI ou EPS é preciso o Inkscape (gratuito: inkscape.org).');
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'vectorstudio-')), input = path.join(dir, 'entrada' + ext), output = path.join(dir, 'saida.svg');
  try {
    fs.writeFileSync(input, bytes);
    await new Promise((resolve, reject) => execFile(inkscape, [input, ...(ext === '.pdf' && page > 1 ? [`--pages=${Math.round(page)}`] : []), ...(ext === '.pdf' ? ['--pdf-font-strategy=substitute'] : []), '--export-type=svg', '--export-plain-svg', `--export-filename=${output}`], { windowsHide: true, timeout: 180000, maxBuffer: 16 * 1024 * 1024 }, error => {
      if (fs.existsSync(output)) resolve(null); else reject(new Error(error?.killed ? 'A conversão demorou mais de 3 minutos.' : `O Inkscape não conseguiu ler o arquivo${ext === '.eps' ? ' (EPS exige o Ghostscript)' : ''}.`));
    }));
    return fs.readFileSync(output, 'utf8');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
ipcMain.handle('vs:convert-external', async (_event, request) => {
  const ext = path.extname(String(request?.name ?? '')).toLowerCase();
  if (ext === '.dwg') { try { return { ok: true, svg: '', dxf: await convertDwg(Buffer.from(request.bytes)) }; } catch (error) { return { ok: false, error: error.message }; } }
  if (!EXTERNAL.includes(ext)) return { ok: false, error: 'Formato não suportado.' };
  try { return { ok: true, svg: await convertToSvg(Buffer.from(request.bytes), ext, Number(request.page) || 1) }; } catch (error) { return { ok: false, error: error.message }; }
});

module.exports = { EXTERNAL, convertToSvg, convertDwg, cdrToPdf, pdfPageCount, prewarmInkscape };
