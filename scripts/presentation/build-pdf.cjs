// Monta a mini apresentação do GFX Studio (slides 16:9 na identidade "vidro escuro") e grava em PDF.
// Uso: npx electron scripts/presentation/build-pdf.cjs <pasta-das-fotos> <saída.pdf>
// As fotos vêm de capture.cjs; o ícone e a arte do instalador, de build/.
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const [shots, outPdf] = process.argv.slice(-2);
const root = path.join(__dirname, '..', '..');
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const img = file => 'data:image/png;base64,' + readFileSync(file).toString('base64');
const shot = name => img(path.join(shots, name + '.png'));
const icon = img(path.join(root, 'build', 'icon.png')), sidebar = img(path.join(root, 'build', 'installerSidebar.png'));
const today = new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

const slide = (n, body, cls = '') => `<section class="slide ${cls}"><div class="glow"></div>${body}<footer><span><img src="${icon}">GFX Studio</span><span>${n} / 8</span></footer></section>`;
const list = items => `<ul>${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
const chips = items => `<div class="chips">${items.map(i => `<span>${i}</span>`).join('')}</div>`;
const frame = (src, cls = '') => `<div class="frame ${cls}"><img src="${src}"></div>`;

const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><style>
@page{size:1280px 720px;margin:0}
*{box-sizing:border-box}html,body{margin:0;background:#050506}
body{font-family:'Segoe UI',system-ui,sans-serif;color:#f4f4f6;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.slide{position:relative;width:1280px;height:720px;overflow:hidden;page-break-after:always;padding:64px 72px;
  background:radial-gradient(1200px 600px at 20% -10%,#26262b 0%,#0e0e10 55%,#060607 100%)}
.glow{position:absolute;right:-160px;bottom:-200px;width:620px;height:520px;border-radius:50%;background:radial-gradient(closest-side,rgba(231,161,94,.30),rgba(231,161,94,0));pointer-events:none}
footer{position:absolute;left:72px;right:72px;bottom:28px;display:flex;justify-content:space-between;font-size:13px;color:#7d7d86;letter-spacing:.3px}
footer span{display:flex;align-items:center;gap:8px}footer img{width:18px;height:18px}
.kicker{font-size:14px;letter-spacing:3px;text-transform:uppercase;color:#e7a15e;font-weight:600;margin:0 0 14px}
h1{font-size:76px;font-weight:600;margin:0;letter-spacing:-1px;color:#f1f1f4;text-shadow:0 1px 0 rgba(255,255,255,.15)}
h2{font-size:42px;font-weight:600;margin:0 0 22px;letter-spacing:-.5px;color:#ececf0}
p.lead{font-size:20px;line-height:1.5;color:#b4b4bd;margin:0 0 22px}
.line{width:120px;height:2px;background:linear-gradient(90deg,#e7a15e,rgba(231,161,94,0));margin:22px 0}
ul{margin:0;padding:0;list-style:none}li{position:relative;padding:0 0 0 22px;margin:0 0 13px;font-size:18px;line-height:1.45;color:#d6d6dc}
li::before{content:"";position:absolute;left:0;top:10px;width:8px;height:8px;border-radius:50%;background:#e7a15e;box-shadow:0 0 10px rgba(231,161,94,.7)}
li b{color:#fff;font-weight:600}
.cols{display:grid;grid-template-columns:400px 1fr;gap:44px;align-items:center;height:560px}
.frame{border-radius:16px;overflow:hidden;background:#000;box-shadow:0 0 0 1px rgba(255,255,255,.14),0 30px 70px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.2)}
.frame img{display:block;width:100%}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 18px}.chips span{padding:6px 13px;border-radius:999px;font-size:14px;font-weight:600;color:#f1f1f4;background:linear-gradient(180deg,rgba(255,255,255,.12),rgba(255,255,255,.04));box-shadow:inset 0 0 0 1px rgba(255,255,255,.14)}
.label{font-size:13px;color:#8e8e97;margin:0 0 6px;letter-spacing:.4px;text-transform:uppercase}
.cover{display:grid;grid-template-columns:1fr 420px;align-items:center;padding:0 90px}
.cover .icon{width:400px;height:400px;filter:drop-shadow(0 30px 60px rgba(0,0,0,.7)) drop-shadow(0 0 40px rgba(231,161,94,.18))}
.cover p.lead{font-size:24px}.meta{font-size:15px;color:#8e8e97}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:40px}
.card{padding:30px 28px 18px;min-height:330px;border-radius:16px;background:linear-gradient(180deg,rgba(255,255,255,.07),rgba(255,255,255,.02));box-shadow:inset 0 0 0 1px rgba(255,255,255,.1),inset 0 1px 0 rgba(255,255,255,.12)}
.card h3{margin:0 0 20px;font-size:24px;font-weight:600;color:#fff}.card li{font-size:17px;margin-bottom:16px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:26px;margin-top:8px}
.id{display:grid;grid-template-columns:300px 1fr;gap:40px;align-items:start}
.swatches{display:flex;gap:10px;margin:16px 0 24px}.swatches div{width:52px;height:52px;border-radius:12px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
.swatches small{display:block;font-size:11px;color:#8e8e97;margin-top:58px;width:70px}
</style></head><body>
${slide(1, `<div class="cover" style="height:100%"><div>
  <p class="kicker">Apresentação</p><h1>GFX Studio</h1><div class="line"></div>
  <p class="lead">Editor vetorial profissional para Windows, feito para o dia a dia de comunicação visual, impressão e corte.</p>
  <p class="meta">Versão ${version} · ${today}</p></div>
  <img class="icon" src="${icon}"></div>`, 'cover-slide')}
${slide(2, `<div class="cols"><div><p class="kicker">Visão geral</p><h2>Um editor vetorial completo, que funciona sem internet</h2>
  ${list(['<b>Interface no padrão CorelDRAW</b>: menus nos mesmos lugares e área de trabalho personalizável', 'Desenho em <b>vetor de verdade</b>, com zoom sem perder qualidade', '<b>Abre arquivos .cdr</b> com duplo clique e mostra a miniatura no Explorador', 'Instalado no computador: <b>tudo fica no seu PC</b>'])}</div>
  ${frame(shot('02-editor'))}</div>`)}
${slide(3, `<div class="cols"><div><p class="kicker">Desenho e edição</p><h2>Precisão de nó em nó</h2>
  ${list(['Retângulo, elipse, polígono, estrela, espiral, Bézier, caneta e mão livre', '<b>Ferramenta Forma</b>: arredondar cantos, juntar pontas, excluir trechos', '<b>Operações booleanas</b>, PowerClip, construtor de formas, faca e borracha', 'Contorno com pontas, cantos, tracejado e setas; <b>converter contorno em forma</b> fiel ao traço'])}</div>
  ${frame(shot('07-caneta'))}</div>`)}
${slide(4, `<div class="cols"><div><p class="kicker">Cores</p><h2>Cores e degradês no estilo do Photoshop</h2>
  ${list(['Paletas <b>CMYK</b> e <b>RGB</b>; cada cor mantém o seu modelo', '<b>Ferramenta Degradê (G)</b>: arraste do início ao fim — linear, radial ou refletido', 'Editor com pontos de <b>opacidade</b> e de <b>cor</b>, predefinições e as suas próprias', 'Cores especiais de corte (<b>CutContour</b>) para o software da máquina'])}</div>
  ${frame(shot('05-editor-degrade'))}</div>`)}
${slide(5, `<div class="cols"><div><p class="kicker">Arquivos</p><h2>Abre o que chega e entrega o que precisa</h2>
  <p class="label">Abre</p>${chips(['GFXS', 'CDR', 'PDF', 'AI', 'EPS', 'SVG', 'DXF', 'DWG', 'PLT', 'PSD', 'EMF'])}
  <p class="label">Exporta</p>${chips(['PDF', 'CDR', 'SVG', 'EPS', 'DXF', 'DWG', 'PLT', 'PNG', 'JPG', 'WebP'])}
  ${list(['Exportar com <b>prévia ao vivo</b>, tamanho em pixels e do arquivo'])}</div>
  ${frame(shot('06-exportar'))}</div>`)}
${slide(6, `<p class="kicker">Produção</p><h2>Do arquivo à máquina</h2><p class="lead">Tudo o que a comunicação visual pede, no mesmo programa.</p>
  <div class="cards">
   <div class="card"><h3>Corte</h3>${list(['Linha de corte automática em volta da arte', 'Cor especial CutContour', 'Exporta PLT, DXF e DWG', 'Faca, borracha e construtor de formas'])}</div>
   <div class="card"><h3>Impressão</h3>${list(['Banner com bainha e ilhós', 'Páginas de tamanhos diferentes', 'PDF com várias páginas', 'Visualização antes de imprimir'])}</div>
   <div class="card"><h3>Imagens</h3>${list(['Rastrear bitmap em vetor', 'Remover fundo com IA', 'Desfoque, ruído, pincel e carimbo', 'Recorte e máscara de camada'])}</div>
  </div>`)}
${slide(7, `<p class="kicker">Identidade visual</p><h2>Vidro escuro</h2>
  <div class="id"><div><img src="${icon}" style="width:220px;filter:drop-shadow(0 20px 40px rgba(0,0,0,.7))">
   <div class="swatches"><div style="background:#0b0b0c"><small>Preto vidro #0B0B0C</small></div><div style="background:linear-gradient(180deg,#fff,#c9c9d0)"><small>Prata #C9C9D0</small></div><div style="background:#e7a15e"><small>Âmbar #E7A15E</small></div></div></div>
   <div><div class="two">${frame(shot('02-editor'))}${frame(shot('08-tema-claro'))}</div>
   <p class="lead" style="font-size:16px;margin-top:18px">Pena de vetor em vidro fosco com reflexos âmbar. Tema escuro (padrão) e tema claro com a mesma identidade.</p></div></div>`)}
${slide(8, `<div class="cols" style="grid-template-columns:1fr 240px"><div><p class="kicker">Instalação</p><h2>Instalador próprio, pronto para o dia a dia</h2>
  ${list(['Windows 10 e 11 (64 bits)', 'Atualiza <b>por cima</b> da versão anterior: desenhos e preferências continuam', 'Atalhos na Área de Trabalho e no menu Iniciar', 'Backup automático e recuperação depois de um fechamento inesperado'])}
  <div class="line"></div><p class="meta">GFX Studio ${version}</p></div>
  <div class="frame" style="border-radius:12px"><img src="${sidebar}" style="image-rendering:auto"></div></div>`)}
</body></html>`;

app.whenReady().then(async () => {
  const file = path.join(shots, 'apresentacao.html');
  writeFileSync(file, html);
  const win = new BrowserWindow({ width: 1280, height: 720, show: false });
  await win.loadFile(file);
  await new Promise(r => setTimeout(r, 1200));
  const pdf = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } });
  writeFileSync(outPdf, pdf);
  console.log('PDF gravado:', outPdf, Math.round(pdf.length / 1024) + ' KB');
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
