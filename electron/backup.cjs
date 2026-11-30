// Backup automático dos documentos com alterações (pasta de dados do usuário).
const { app, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// Backup automático: um .vectorstudio + um .json (nome, caminho original, hora) por documento com alterações.
const backupDir = () => path.join(app.getPath('userData'), 'Backup automático');
const backupFile = (key, ext) => { if (!/^[a-zA-Z0-9_-]{1,80}$/.test(String(key))) throw new Error('Chave de backup inválida.'); return path.join(backupDir(), key + ext); };
const reply = run => { try { return { ok: true, value: run() }; } catch (error) { return { ok: false, error: error.message }; } };
ipcMain.handle('vs:backup-write', (_event, request) => reply(() => {
  const content = String(request?.content ?? '');
  if (content.length > 12 * 1024 * 1024) throw new Error('documento grande demais para o backup');
  fs.mkdirSync(backupDir(), { recursive: true });
  const file = backupFile(request.key, '.vectorstudio'), meta = request?.meta ?? {};
  fs.writeFileSync(file + '.salvando', content, 'utf8'); fs.renameSync(file + '.salvando', file);
  fs.writeFileSync(backupFile(request.key, '.json'), JSON.stringify({ name: String(meta.name ?? 'Sem título'), path: meta.path ? String(meta.path) : undefined, saved: Number(meta.saved) || Date.now() }), 'utf8');
}));
ipcMain.handle('vs:backup-remove', (_event, request) => reply(() => { for (const ext of ['.vectorstudio', '.json']) fs.rmSync(backupFile(request?.key, ext), { force: true }); }));
ipcMain.handle('vs:backup-list', () => reply(() => {
  if (!fs.existsSync(backupDir())) return [];
  return fs.readdirSync(backupDir()).filter(f => f.endsWith('.vectorstudio')).map(f => {
    const key = f.slice(0, -'.vectorstudio'.length), file = path.join(backupDir(), f);
    let meta = {}; try { meta = JSON.parse(fs.readFileSync(backupFile(key, '.json'), 'utf8')); } catch { /* sem metadados: usa o arquivo */ }
    return { key, name: meta.name ?? key, path: meta.path, saved: meta.saved ?? fs.statSync(file).mtimeMs };
  }).filter(b => /^[a-zA-Z0-9_-]{1,80}$/.test(b.key));
}));
ipcMain.handle('vs:backup-read', (_event, request) => reply(() => fs.readFileSync(backupFile(request?.key, '.vectorstudio'), 'utf8')));
ipcMain.handle('vs:backup-folder', async () => { fs.mkdirSync(backupDir(), { recursive: true }); await shell.openPath(backupDir()); });
