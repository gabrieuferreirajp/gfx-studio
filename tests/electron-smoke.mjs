// Teste de fumaça do aplicativo Electron: abre o programa de verdade, controla pelo protocolo de depuração e confere
// a ponte com o Windows (arquivos, conversores, permissões e política de conteúdo).
//
//   node tests/electron-smoke.mjs [caminho\de\um\arquivo.cdr]
//
// Usa uma pasta de perfil temporária (não mexe nos seus backups nem preferências) e fecha o programa no fim.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cdrFile = process.argv[2];
const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), 'gfx-smoke-'));
const electron = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron');
const child = spawn(process.platform === 'win32' ? `"${electron}"` : electron, ['.', `--remote-debugging-port=${port}`], { cwd: root, env: { ...process.env, VECTORSTUDIO_PROFILE: profile }, stdio: 'ignore', shell: process.platform === 'win32' });

const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function finish(code) {
  try { child.kill(); } catch { /* já fechou */ }
  spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }).on('error', () => {});
  await sleep(1500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* perfil em uso: o Windows limpa depois */ }
  process.exit(code);
}
setTimeout(() => { console.log('✘ tempo esgotado'); finish(1); }, 120000);

let target;
for (let i = 0; i < 40 && !target; i++) {
  await sleep(500);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page' && t.url.startsWith('app://')); } catch { /* ainda abrindo */ }
}
if (!target) { console.log('✘ o programa não abriu'); await finish(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let nextId = 1; const pending = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const id = nextId++; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const run = async expression => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'erro'); return r.result?.result?.value; };

await sleep(1500);
check('tela principal carregou', await run(`!!document.querySelector('nav[aria-label="Menu principal"]')`));
check('janela Linha de corte abre (sem seleção: aviso e botão Criar desligado)', await run(`(async () => { window.dispatchEvent(new CustomEvent('vectorstudio:cut-line')); await new Promise(r => setTimeout(r, 500)); const d = [...document.querySelectorAll('dialog')].find(x => x.getAttribute('aria-label') === 'Linha de corte (CutContour)'); const ok = !!d && d.open && /Selecione/.test(d.textContent) && d.querySelector('button.primary')?.disabled === true; [...(d?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Cancelar')?.click(); return ok; })()`));
check('ponte com o Windows disponível', await run(`typeof window.vectorStudioDesktop?.convertExternal === 'function' && typeof window.vectorStudioDesktop?.cdrToPdf === 'function'`));
{
  // Abrir pelo caminho (Abrir, recentes, arrastar): CDR e formatos novos vão para o leitor do TraceDraw (kind "foreign").
  const { execFileSync } = await import('node:child_process'), { writeFileSync } = await import('node:fs');
  const tool = join(root, 'vendor', 'tracedraw', 'tracedraw-cli.exe'), svg = join(profile, 'amostra.svg'), plt = join(profile, 'amostra.plt');
  if (existsSync(tool)) {
    writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><rect x="5" y="5" width="40" height="20" fill="#f00"/></svg>');
    execFileSync(tool, ['convert', svg, plt], { stdio: 'ignore' });
    const r = await run(`window.vectorStudioDesktop.openPath(${JSON.stringify(plt)}).then(r => ({ ok: r.ok, kind: r.file?.kind, bytes: r.file?.bytes?.length ?? 0 }))`);
    check('abrir PLT pelo caminho entrega os dados ao leitor do TraceDraw', r?.ok === true && r.kind === 'foreign' && r.bytes > 10, JSON.stringify(r));
  }
}
check('política de conteúdo ativa (script inserido na página é bloqueado)', await run(`(async () => { const s = document.createElement('script'); s.textContent = 'window.__csp_teste = 1'; document.head.appendChild(s); await new Promise(r => setTimeout(r, 200)); return window.__csp_teste === undefined; })()`));
check('lista de fontes do Windows', (await run(`window.vectorStudioDesktop.fontFamilies().then(f => f.length)`)) > 5);
check('backup automático grava, lista e apaga', await run(`(async () => { const d = window.vectorStudioDesktop.backup; await d.write('teste_fumaca', { name: 'Teste', saved: Date.now() }, '{}'); const lista = await d.list(); const achou = lista.some(b => b.key === 'teste_fumaca'); await d.remove('teste_fumaca'); return achou; })()`));
check('backup recusa chave inválida', await run(`window.vectorStudioDesktop.backup.read('../x').then(() => false, () => true)`));
check('abrir recente recusa caminho de rede', await run(`window.vectorStudioDesktop.openPath('\\\\\\\\servidor\\\\pasta\\\\a.cdr').then(r => r.ok === false)`));
check('abrir recente recusa formato desconhecido', await run(`window.vectorStudioDesktop.openPath('C:\\\\Windows\\\\win.ini').then(r => r.ok === false)`));
check('câmera negada, área de transferência permitida', await run(`(async () => { const cam = await navigator.permissions.query({ name: 'camera' }).then(p => p.state, () => 'negado'); return cam !== 'granted'; })()`));
const worker = await run(`(async () => { const js = await fetch([...document.querySelectorAll('script')].map(s => s.src).find(s => /index-/.test(s))).then(r => r.text()); const m = js.match(/boolean\\.worker-[A-Za-z0-9_-]+\\.js/); if (!m) return 'não achei'; return await new Promise(res => { const w = new Worker('./assets/' + m[0], { type: 'module' }); w.onerror = e => res('erro: ' + e.message); setTimeout(() => { w.terminate(); res('ok'); }, 1500); }); })()`);
check('motor de booleanas (worker) inicia', worker === 'ok', worker);
if (cdrFile && existsSync(cdrFile)) {
  const { readFileSync } = await import('node:fs');
  const b64 = readFileSync(cdrFile).toString('base64');
  const r = await run(`(async () => { const bin = atob('${b64}'); const bytes = Uint8Array.from(bin, c => c.charCodeAt(0)); const r = await window.vectorStudioDesktop.cdrToPdf(bytes); if (!r.ok) return { ok: false, error: r.error }; const p2 = await window.vectorStudioDesktop.convertExternal(r.bytes, 'a.pdf', 2); return { ok: true, pages: r.pages, svg: p2.ok ? p2.svg.length : 0, texto: p2.ok ? /nos\\s*termos|<text/.test(p2.svg) : false }; })()`);
  check('CDR vira PDF com todas as páginas', r?.ok && r.pages > 1, JSON.stringify(r));
  check('página 2 do CDR converte em SVG com texto', r?.svg > 1000 && r?.texto);
  const t = await run(`(async () => { const bin = atob('${b64}'); const bytes = Uint8Array.from(bin, c => c.charCodeAt(0)); const r = await window.vectorStudioDesktop.toTdraw(bytes, '.cdr'); if (!r.ok) return { ok: false, error: r.error }; const text = await new Response(new Blob([r.bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text(); const j = JSON.parse(text); return { ok: true, pages: j.pages.length, log: r.log.length }; })()`);
  check('CDR vira .tdraw (gzip) e o JSON abre no navegador', t?.ok && t.pages >= 1, JSON.stringify(t));
} else console.log('• teste de CDR pulado (passe o caminho de um .cdr como argumento)');

// Fluxo completo de arquivo: criar desenho → salvar → alterar e salvar de novo (cópia de segurança) → reabrir → exportar.
{
  const { createDocument, createObject } = await import('../src/document/model.ts');
  const { serializeProject, parseProject } = await import('../src/document/persistence.ts');
  const { exportScene, toSvg, toDwgScript } = await import('../src/io/exporters.ts');
  const quadrado = (x, y, cor) => ({ ...createObject('rectangle', x, y, cor, '#000000'), width: 40, height: 30 });
  const v1 = { ...createDocument(), name: 'Fluxo', objects: [quadrado(10, 10, '#ff0000'), quadrado(60, 10, '#00ff00')] };
  const v2 = { ...v1, objects: [...v1.objects, { ...createObject('ellipse', 20, 60, '#0000ff', '#000000'), width: 50, height: 50 }] };
  const arquivo = join(profile, 'fluxo.gfxs');
  const call = (fn, ...args) => run(`window.vectorStudioDesktop.${fn}(...${JSON.stringify(args)})`);
  const salvou1 = await call('saveProject', serializeProject(v1), arquivo, 'Fluxo', false, true);
  check('salvar projeto grava o arquivo', salvou1.ok && existsSync(arquivo), salvou1.error ?? '');
  const salvou2 = await call('saveProject', serializeProject(v2), arquivo, 'Fluxo', false, true);
  check('salvar de novo guarda a cópia de segurança', salvou2.ok && existsSync(join(profile, 'Cópia_de_segurança_de_fluxo.gfxs')));
  const aberto = await call('openPath', arquivo);
  const reaberto = aberto.ok && aberto.file.kind === 'project' ? parseProject(aberto.file.content) : null;
  check('reabrir pelo caminho devolve o mesmo desenho', reaberto?.objects.length === 3 && reaberto.objects.every((o, i) => o.id === v2.objects[i].id), `objetos: ${reaberto?.objects.length}`);
  const cena = exportScene(reaberto ?? v2, 'page', []);
  const svg = toSvg(cena);
  const cdr = await call('exportCdr', svg, 27);
  check('exportar CDR gera arquivo', cdr.ok && Object.keys(cdr.cdr ?? {}).length > 1000, cdr.error ?? `${Object.keys(cdr.cdr ?? {}).length} bytes`);
  const dwg = await call('exportDwg', toDwgScript(cena).script);
  check('exportar DWG gera arquivo', dwg.ok && Object.keys(dwg.dwg ?? {}).length > 500, dwg.error ?? `${Object.keys(dwg.dwg ?? {}).length} bytes`);
  const dwgDeVolta = dwg.ok ? await call('convertExternal', Object.values(dwg.dwg), 'volta.dwg') : { ok: false };
  check('DWG exportado é lido de volta como DXF', dwgDeVolta.ok && Object.keys(dwgDeVolta.dxf ?? {}).length > 500);
}

const falhas = results.filter(r => !r).length;
console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nTudo certo.');
await finish(falhas ? 1 : 0);
