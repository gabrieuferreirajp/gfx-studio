// Fotografa telas do GFX Studio para a apresentação. Precisa do servidor de desenvolvimento aberto (npm run dev,
// porta 5174). Uso: npx electron scripts/presentation/capture.cjs <pasta-de-saída> <clip.txt>
// Usa uma sessão nova e vazia (sem preferências), então abre como numa instalação nova: tema escuro.
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const [out, clipFile] = process.argv.slice(-2);
const URL = process.env.GFX_URL || 'http://127.0.0.1:5174/';
const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  mkdirSync(out, { recursive: true });
  const win = new BrowserWindow({ width: 1600, height: 960, show: false, webPreferences: { partition: 'apresentacao-' + Date.now(), backgroundThrottling: false } });
  const js = code => win.webContents.executeJavaScript(`(async()=>{${code}})()`);
  const key = async (keyCode, modifiers = []) => { for (const type of ['keyDown', 'char', 'keyUp']) { if (type === 'char' && (modifiers.length || keyCode.length > 1)) continue; win.webContents.sendInputEvent({ type, keyCode, modifiers }); } await wait(400); };
  const shot = async name => { await wait(900); const image = await win.webContents.capturePage(); writeFileSync(path.join(out, name + '.png'), image.toPNG()); console.log('foto:', name); };
  const click = async selector => { const ok = await js(`const el=${selector};if(!el)return false;el.click();return true;`); await wait(500); if (!ok) console.log('não achei:', selector); return ok; };
  await win.loadURL(URL); await wait(3000);
  await click(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Agora não')`);
  await shot('01-boas-vindas');
  await click(`[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Novo documento'||b.textContent.trim()==='Novo documento')`);
  await wait(800);
  // Cola o desenho de exemplo (objetos do próprio GFX Studio).
  await js(`const dt=new DataTransfer();dt.setData('text/plain',${JSON.stringify(readFileSync(clipFile, 'utf8'))});window.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true}));return true;`);
  await wait(800);
  await click(`[...document.querySelectorAll('button')].find(b=>/Ajustar à tela/.test(b.textContent||'')||/Ajustar à tela/.test(b.title||''))`);
  await js(`document.querySelector('.workspace')?.focus();return true;`);
  await key('Escape');
  await shot('02-editor');
  // Seleciona o círculo (2º objeto) pelo painel? Mais simples: tudo selecionado, ferramenta Degradê e o editor.
  await key('A', ['control']);
  await shot('03-selecao');
  await key('G');
  await shot('04-ferramenta-degrade');
  await click(`document.querySelector('.gradient-tool-swatch')`);
  await shot('05-editor-degrade');
  await click(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Cancelar')`);
  await key('V');
  await key('E', ['control']);
  await wait(800);
  await js(`const s=document.querySelector('.export-dialog select');if(s){Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'png');s.dispatchEvent(new Event('change',{bubbles:true}));}return true;`);
  await wait(4000);
  await shot('06-exportar');
  await click(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Cancelar')`);
  await key('F12');
  await shot('07-caneta');
  await click(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Cancelar')`);
  // Tema claro, para mostrar os dois.
  await click(`[...document.querySelectorAll('button')].find(b=>/tema claro/i.test(b.getAttribute('aria-label')||''))`);
  await key('Escape');
  await shot('08-tema-claro');
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
