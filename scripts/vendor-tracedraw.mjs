// Copia o conversor de linha de comando do TraceDraw (tracedraw-cli, licenças MIT/Apache-2.0, leitor e gravador de
// .cdr próprios e independentes) para vendor/tracedraw, junto com as licenças. Procura a instalação comum
// (Arquivos de Programas ou a do usuário) e a da Microsoft Store, e fica com a versão mais nova.
// O GFX Studio usa esse conversor para abrir CDR/PDF/AI/EPS (.tdraw) e para "Salvar como CDR".
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const ps = command => { try { return execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim(); } catch { return ''; } };
const version = exe => { try { return execFileSync(exe, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/\d+\.\d+\.\d+/)?.[0] ?? ''; } catch { return ''; } };
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

const candidates = [];
// Instalação comum: chave de desinstalação do Windows, com as pastas padrão como reserva.
const uninstall = ps("Get-ItemProperty HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*,HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* -ErrorAction SilentlyContinue | Where-Object DisplayName -like 'TraceDraw*' | ForEach-Object { $_.InstallLocation + '|' + $_.DisplayVersion }");
for (const line of uninstall.split(/\r?\n/).filter(Boolean)) { const [dir, v] = line.split('|'); candidates.push({ dir: dir.replace(/[\\"]+$/, ''), version: v ?? '' }); }
for (const dir of [process.env.ProgramFiles && join(process.env.ProgramFiles, 'TraceDraw'), process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'TraceDraw')]) if (dir) candidates.push({ dir, version: '' });
// Microsoft Store: a pasta WindowsApps não pode ser listada, mas o PowerShell informa onde o pacote está.
const store = ps('Get-AppxPackage IghorToth.TraceDraw | Sort-Object Version | Select-Object -Last 1 | ForEach-Object { $_.InstallLocation + \'|\' + $_.Version }');
if (store) { const [dir, v] = store.split('|'); candidates.push({ dir, version: v ?? '' }); }

let best = null;
for (const c of candidates) {
  const exe = join(c.dir, 'tracedraw-cli.exe');
  if (!c.dir || !existsSync(exe)) continue;
  const v = c.version.match(/\d+\.\d+\.\d+/)?.[0] || version(exe) || '0.0.0';
  if (!best || newer(v, best.version)) best = { dir: c.dir, version: v };
}
if (!best) { console.error('TraceDraw não encontrado. Instale pelo site (github.com/tracedraw/tracedraw/releases) ou pela Microsoft Store.'); process.exit(1); }
const to = new URL('../vendor/tracedraw/', import.meta.url);
mkdirSync(to, { recursive: true });
for (const file of ['tracedraw-cli.exe', 'LICENSE-MIT', 'LICENSE-APACHE', 'README.md']) if (existsSync(join(best.dir, file))) cpSync(join(best.dir, file), new URL(file, to));
console.log(`tracedraw-cli ${best.version} copiado de ${best.dir} para vendor/tracedraw.`);
