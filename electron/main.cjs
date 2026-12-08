// Processo principal do GFX Studio para Windows: janela, protocolo local, abrir/salvar arquivos e impressão (o resto está em fonts, converters e backup).
const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const DIST = path.join(__dirname, '..', 'dist');
// Política de conteúdo: só o próprio programa (sem scripts de fora, sem eval); imagens e fontes também de data: e blob: (arquivos abertos).
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'";
// O motor de booleanas (Paper.js) roda num worker isolado, sem tela nem rede, e precisa de eval: a exceção vale só para ele.
const CSP_BOOLEAN_WORKER = CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'");
// Arquivos que a interface pode pedir por caminho (recentes, arrastar): caminho local comum e formato conhecido; nunca rede (\servidor) nem dispositivo.
const OPENABLE = /\.(?:gfxs|vectorstudio|svg|cdr|pdf|ai|eps|dxf|dwg|plt|emf|wmf|psd|cmx|ps|prn|docx|rtf|txt)$/i;
/** Lidos pelo conversor do TraceDraw (.tdraw): a janela recebe os bytes e faz a conversão, com o Inkscape como reserva nos formatos antigos. */
const FOREIGN = ['.cdr', '.pdf', '.ai', '.eps', '.plt', '.emf', '.wmf', '.psd', '.cmx', '.ps', '.prn', '.docx', '.rtf', '.txt'];
const isOpenablePath = file => typeof file === 'string' && path.isAbsolute(file) && !/^[\\/]{2}/.test(file) && OPENABLE.test(file);
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, allowServiceWorkers: false, corsEnabled: true, stream: true } }]);
let window = null;
const pendingFiles = [];
// Projeto do GFX Studio: .gfxs (as versões antigas gravavam .vectorstudio, que continua abrindo).
const isProject = file => /\.(?:gfxs|vectorstudio)$/i.test(file);
// Arquivo aberto pelo Windows (duplo clique ou "Abrir com"): projeto ou outro formato que o GFX Studio abre (.cdr etc.).
const projectArgument = argv => argv.slice(1).find(arg => OPENABLE.test(arg) && fs.existsSync(arg));

function sendFile(file) {
  if (!file) return;
  try {
    // Outros formatos (.cdr etc.): a janela abre pelo mesmo caminho do "Abrir recente", que converte o arquivo.
    if (!isProject(file)) { const payload = { name: path.basename(file), path: file }; if (window && !window.webContents.isLoading()) window.webContents.send('vs:open-file', payload); else pendingFiles.push(payload); return; }
    const stats = fs.statSync(file);
    if (stats.size > 10 * 1024 * 1024) throw new Error('O arquivo excede o limite de 10 MB.');
    const payload = { name: path.basename(file), path: file, content: fs.readFileSync(file, 'utf8') };
    if (window && !window.webContents.isLoading()) window.webContents.send('vs:open-file', payload); else pendingFiles.push(payload);
  } catch (error) { dialog.showErrorBox('GFX Studio', `Não foi possível abrir ${file}: ${error.message}`); }
}

// Preferências do aplicativo (pasta da última exportação), na pasta de dados do usuário.
const preferencesFile = () => path.join(app.getPath('userData'), 'preferencias.json');
function readPreferences() { try { return JSON.parse(fs.readFileSync(preferencesFile(), 'utf8')); } catch { return {}; } }
function writePreferences(patch) { try { fs.writeFileSync(preferencesFile(), JSON.stringify({ ...readPreferences(), ...patch }), 'utf8'); } catch { /* sem permissão de gravação: só não lembra */ } }

function createWindow() {
  window = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, show: false, backgroundColor: '#0b0b0c',
    title: 'GFX Studio', icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  window.setMenu(null);
  // Ortografia (Ferramentas de escrita): o corretor do Windows sublinha a palavra; o botão direito mostra sugestões.
  window.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable || !params.misspelledWord) return;
    const items = params.dictionarySuggestions.slice(0, 8).map(word => ({ label: word, click: () => window.webContents.replaceMisspelling(word) }));
    Menu.buildFromTemplate([...(items.length ? items : [{ label: 'Nenhuma sugestão', enabled: false }]), { type: 'separator' }, { label: 'Adicionar ao dicionário', click: () => window.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) }]).popup({ window });
  });
  window.once('ready-to-show', () => { window.maximize(); window.show(); });
  window.webContents.on('did-finish-load', () => { while (pendingFiles.length) window.webContents.send('vs:open-file', pendingFiles.shift()); });
  // Links externos abrem no navegador padrão; a janela do editor nunca navega para fora do app.
  window.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  window.webContents.on('will-navigate', event => event.preventDefault());
  // Fechar: o próprio editor pergunta (Salvar / Não salvar / Cancelar) na janela do GFX Studio e confirma por vs:close-confirmed.
  window.on('close', event => {
    if (window.webContents.isCrashed() || window.webContents.isLoading()) return;
    event.preventDefault();
    window.webContents.send('vs:close-request');
  });
  // Exportar sempre pergunta onde gravar e começa na última pasta usada, com o formato escolhido no filtro.
  window.webContents.session.on('will-download', (_event, item) => {
    const name = item.getFilename(), ext = path.extname(name).slice(1).toLowerCase(), last = readPreferences().exportDir;
    const dir = last && fs.existsSync(last) ? last : app.getPath('documents');
    item.setSaveDialogOptions({ title: 'Exportar', defaultPath: path.join(dir, name), filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }, { name: 'Todos os arquivos', extensions: ['*'] }] : [] });
    item.once('done', (_e, state) => { if (state === 'completed' && item.getSavePath()) writePreferences({ exportDir: path.dirname(item.getSavePath()) }); });
  });
  window.loadURL('app://vectorstudio/index.html');
  window.on('closed', () => { window = null; });
}

require('./fonts.cjs');
const { EXTERNAL, convertToSvg, convertDwg, cdrToPdf, pdfPageCount, prewarmInkscape } = require('./converters.cjs');
require('./backup.cjs');
// Imprimir: o editor monta o HTML das páginas; uma janela oculta abre a impressão do Windows no tamanho da página.
ipcMain.handle('vs:print', async (_event, request) => {
  const html = String(request?.html ?? '');
  if (!html || html.length > 200 * 1024 * 1024) return { ok: false, error: 'Nada para imprimir.' };
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'vectorstudio-print-')), file = path.join(dir, 'imprimir.html');
  const printer = new BrowserWindow({ show: false, parent: window ?? undefined, webPreferences: { sandbox: true, javascript: false } });
  try {
    fs.writeFileSync(file, html, 'utf8');
    await printer.loadFile(file);
    return await new Promise(resolve => printer.webContents.print({ silent: false, printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } }, (success, reason) => resolve(success ? { ok: true } : reason === 'cancelled' || reason === 'canceled' ? { ok: true, canceled: true } : { ok: false, error: `Falha na impressão: ${reason}` })));
  } catch (error) { return { ok: false, error: error.message }; }
  finally { if (!printer.isDestroyed()) printer.destroy(); fs.rmSync(dir, { recursive: true, force: true }); }
});
/** Lê um arquivo escolhido: projeto (.gfxs ou .vectorstudio), SVG ou formato externo convertido em SVG. */
async function readForEditor(file) {
  const ext = path.extname(file).toLowerCase(), name = path.basename(file);
  if (fs.statSync(file).size > (isProject(file) ? 10 : 300) * 1024 * 1024) throw new Error('O arquivo excede o limite de tamanho.');
  if (isProject(file)) return { kind: 'project', path: file, name, content: fs.readFileSync(file, 'utf8') };
  if (ext === '.svg') return { kind: 'svg', name, source: ext, content: fs.readFileSync(file, 'utf8') };
  // AutoCAD: o DXF é lido pelo editor; o DWG é convertido antes em DXF.
  if (ext === '.dxf') return { kind: 'svg', name, source: ext, content: '', bytes: new Uint8Array(fs.readFileSync(file)) };
  if (ext === '.dwg') return { kind: 'svg', name, source: ext, content: '', bytes: await convertDwg(fs.readFileSync(file)) };
  if (FOREIGN.includes(ext)) return { kind: 'foreign', name, source: ext, bytes: new Uint8Array(fs.readFileSync(file)) };
  // CDR: os bytes vão junto para o editor ler os estilos de texto (peso, alinhamento) gravados no arquivo.
  if (ext === '.pdf') { const bytes = fs.readFileSync(file); return { kind: 'pdf', name, source: ext, content: '', bytes: new Uint8Array(bytes), pages: pdfPageCount(bytes) }; }
  if (ext === '.cdr') { const bytes = fs.readFileSync(file), pdf = await cdrToPdf(bytes); if (pdf) return { kind: 'pdf', name, source: ext, content: '', bytes: pdf.bytes, pages: pdf.pages }; }
  if (EXTERNAL.includes(ext)) { const bytes = fs.readFileSync(file); return { kind: 'svg', name, source: ext, content: await convertToSvg(bytes, ext), ...(ext === '.cdr' ? { bytes: new Uint8Array(bytes) } : {}) }; }
  throw new Error('Formato não suportado.');
}
/** Tela de boas-vindas: tamanho e existência dos arquivos recentes. */
ipcMain.handle('vs:file-info', (_event, request) => (Array.isArray(request?.paths) ? request.paths.slice(0, 20) : []).map(p => { const file = String(p); if (!isOpenablePath(file)) return { path: file, exists: false, size: 0 }; try { const st = fs.statSync(file); return { path: file, exists: st.isFile(), size: st.size }; } catch { return { path: file, exists: false, size: 0 }; } }));
/** Abrir recente: lê um arquivo pelo caminho guardado na lista de recentes. */
ipcMain.handle('vs:open-path', async (_event, request) => {
  const file = String(request?.path ?? '');
  if (!isOpenablePath(file)) return { ok: false, error: 'Caminho inválido ou formato não suportado.' };
  if (!fs.existsSync(file)) return { ok: false, error: `O arquivo não existe mais: ${file}` };
  try { return { ok: true, file: await readForEditor(file) }; } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('vs:open-dialog', async () => {
  const result = await dialog.showOpenDialog(window, { title: 'Abrir', properties: ['openFile'], filters: [{ name: 'Todos os suportados', extensions: ['gfxs', 'vectorstudio', 'cdr', 'pdf', 'ai', 'eps', 'svg', 'dxf', 'dwg', 'plt', 'emf', 'wmf', 'psd', 'cmx', 'ps', 'prn', 'docx', 'rtf', 'txt'] }, { name: 'Projeto GFX Studio', extensions: ['gfxs', 'vectorstudio'] }, { name: 'CorelDRAW', extensions: ['cdr'] }, { name: 'PDF', extensions: ['pdf'] }, { name: 'Illustrator / EPS', extensions: ['ai', 'eps'] }, { name: 'SVG', extensions: ['svg'] }, { name: 'AutoCAD (DXF / DWG)', extensions: ['dxf', 'dwg'] }, { name: 'Plotter e laser (PLT / HPGL)', extensions: ['plt'] }, { name: 'Metarquivo do Windows (EMF / WMF)', extensions: ['emf', 'wmf'] }, { name: 'Photoshop (PSD)', extensions: ['psd'] }, { name: 'CorelDRAW intercâmbio (CMX)', extensions: ['cmx'] }, { name: 'PostScript (PS / PRN)', extensions: ['ps', 'prn'] }, { name: 'Texto (DOCX / RTF / TXT)', extensions: ['docx', 'rtf', 'txt'] }] });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  try { return { ok: true, file: await readForEditor(result.filePaths[0]) }; } catch (error) { return { ok: false, error: error.message }; }
});
/** Salvar: grava no arquivo atual; sem arquivo (ou Salvar como) pergunta o local. */
ipcMain.handle('vs:save-project', async (_event, request) => {
  let file = request?.path;
  if (!file || request?.saveAs) {
    const suggested = String(request?.name || 'Sem título').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') + '.gfxs';
    // Salvar como sugere .gfxs, também para projetos antigos (.vectorstudio).
    const result = await dialog.showSaveDialog(window, { title: request?.saveAs ? 'Salvar como' : 'Salvar', defaultPath: file ? file.replace(/\.vectorstudio$/i, '.gfxs') : path.join(app.getPath('documents'), suggested), filters: [{ name: 'Projeto GFX Studio', extensions: ['gfxs'] }] });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    file = isProject(result.filePath) ? result.filePath : result.filePath + '.gfxs';
  }
  try {
    // Cópia de segurança ao salvar (CorelDRAW: "Cópia_de_segurança_de_<nome>"): guarda a versão anterior do arquivo.
    if (request?.backup && fs.existsSync(file)) { try { fs.copyFileSync(file, path.join(path.dirname(file), 'Cópia_de_segurança_de_' + path.basename(file))); } catch { /* sem permissão: salva mesmo assim */ } }
    // Grava num temporário e renomeia: uma falha no meio não corrompe o arquivo anterior.
    const temporary = file + '.salvando';
    fs.writeFileSync(temporary, String(request.content), 'utf8'); fs.renameSync(temporary, file);
    return { ok: true, path: file, name: path.basename(file) };
  } catch (error) { return { ok: false, error: `Não foi possível salvar: ${error.message}` }; }
});
ipcMain.on('vs:close-confirmed', () => { if (window) window.destroy(); });
ipcMain.on('vs:toggle-fullscreen', () => { if (window) window.setFullScreen(!window.isFullScreen()); });
// Visualização em tela cheia (F9): entra e sai explicitamente.
ipcMain.on('vs:set-fullscreen', (_event, on) => { if (window) window.setFullScreen(on === true); });

// Perfil separado (testes lado a lado com o app instalado aberto): VECTORSTUDIO_PROFILE=<pasta>.
// O programa passou a se chamar GFX Studio: preferências e backups continuam na pasta de dados de antes.
if (process.env.VECTORSTUDIO_PROFILE) app.setPath('userData', path.resolve(process.env.VECTORSTUDIO_PROFILE));
else app.setPath('userData', path.join(app.getPath('appData'), 'Vector Studio'));
if (!app.requestSingleInstanceLock()) app.quit();
else {
  // Fechamento inesperado: um arquivo "em uso" existe enquanto o programa roda e some ao sair normalmente. Se ele já existe ao abrir,
  // a execução anterior travou (ou o Windows desligou): só então a recuperação de documentos aparece sozinha.
  const RUNNING = path.join(app.getPath('userData'), 'em-uso.lock');
  let previousCrash = false;
  try { previousCrash = fs.existsSync(RUNNING); fs.mkdirSync(path.dirname(RUNNING), { recursive: true }); fs.writeFileSync(RUNNING, String(Date.now())); } catch { /* sem pasta de dados: não avisa */ }
  app.on('will-quit', () => { try { fs.rmSync(RUNNING, { force: true }); } catch { /* já removido */ } });
  ipcMain.handle('vs:previous-crash', () => previousCrash);
  app.on('second-instance', (_event, argv) => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } sendFile(projectArgument(argv)); });
  app.whenReady().then(() => {
    protocol.handle('app', async request => {
      const { pathname } = new URL(request.url);
      const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
      if (file !== DIST && !file.startsWith(DIST + path.sep)) return new Response('Não encontrado', { status: 404 });
      const response = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(response.headers);
      headers.set('Content-Security-Policy', /[\\/]boolean\.worker-[^\\/]*\.js$/.test(file) ? CSP_BOOLEAN_WORKER : CSP);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    });
    // Permissões do navegador: só a área de transferência (colar imagens e objetos); câmera, microfone, local etc. ficam negados.
    const allowed = new Set(['clipboard-read', 'clipboard-sanitized-write']);
    const ses = require('electron').session.defaultSession;
    ses.setPermissionRequestHandler((_contents, permission, callback, details) => callback(allowed.has(permission) && String(details?.requestingUrl ?? '').startsWith('app://vectorstudio/')));
    ses.setPermissionCheckHandler((_contents, permission, origin) => allowed.has(permission) && String(origin).startsWith('app://vectorstudio'));
    createWindow();
    sendFile(projectArgument(process.argv));
    setTimeout(prewarmInkscape, 4000);
  });
  app.on('window-all-closed', () => app.quit());
}

