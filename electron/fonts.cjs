// Fontes instaladas no Windows: listar estilos e entregar o arquivo da fonte ao editor (texto em curvas).
const { ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

let fontCache = null;
function readFonts() {
  if (fontCache) return fontCache;
  const keys = ['HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts', 'HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'];
  fontCache = Promise.all(keys.map(key => new Promise(resolve => execFile('reg', ['query', key], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => resolve(error ? '' : stdout)))))
    .then(outputs => {
      const fonts = [];
      const systemDir = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
      for (const output of outputs) for (const line of output.split(/\r?\n/)) {
        const match = line.match(/^\s+(.+?)\s+REG_SZ\s+(.+)$/);
        if (!match || !/\.(ttf|otf)$/i.test(match[2].trim())) continue;
        const name = match[1].replace(/\s*\((TrueType|OpenType)\)\s*$/i, '').trim();
        const file = path.isAbsolute(match[2].trim()) ? match[2].trim() : path.join(systemDir, match[2].trim());
        const bold = /\bbold\b|\bblack\b|\bheavy\b/i.test(name), italic = /\bitalic\b|\boblique\b/i.test(name);
        const family = name.replace(/\b(Bold|Italic|Oblique|Regular)\b/gi, '').replace(/\s+/g, ' ').trim();
        fonts.push({ family, name, bold, italic, file });
      }
      return fonts;
    });
  return fontCache;
}

// Estilos de verdade (lidos dos arquivos): família tipográfica, nome do estilo, peso e itálico; inclui fontes variáveis.
let faceCache = null;
function readFaces() {
  if (faceCache) return faceCache;
  const { readFontFile } = require('./fontInfo.cjs');
  faceCache = readFonts().then(fonts => {
    const seen = new Set(), faces = [];
    for (const f of fonts) { const key = f.file.toLowerCase(); if (seen.has(key) || !fs.existsSync(f.file)) continue; seen.add(key); faces.push(...readFontFile(f.file)); }
    return faces.filter(f => f.family && !/^[0-9a-f]{10,}/i.test(f.family) && !f.family.startsWith('.'));
  });
  return faceCache;
}
ipcMain.handle('vs:font-families', async () => [...new Set((await readFaces()).map(f => f.family))].sort((a, b) => a.localeCompare(b)));
ipcMain.handle('vs:font-faces', async () => (await readFaces()).map(({ family, style, weight, italic, variable }) => ({ family, style, weight, italic, variable })));
ipcMain.handle('vs:font-file', async (_event, request) => {
  const family = String(request?.family ?? '').toLowerCase(), bold = !!request?.bold, italic = !!request?.italic, weight = Number(request?.weight) || (bold ? 700 : 400);
  // Primeiro pelos estilos lidos dos arquivos (peso mais próximo, mesmo itálico); fonte variável não serve para o contorno exato.
  const faces = (await readFaces()).filter(f => f.family.toLowerCase() === family && f.italic === italic);
  if (faces.length) {
    const face = faces.reduce((a, b) => Math.abs(b.weight - weight) < Math.abs(a.weight - weight) ? b : a);
    if (face.variable) return null;
    if (fs.existsSync(face.file)) { const data = fs.readFileSync(face.file); return { bytes: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), synthetic: false }; }
  }
  const fonts = (await readFonts()).filter(f => f.family.toLowerCase() === family || f.name.toLowerCase() === family);
  const font = fonts.find(f => f.bold === bold && f.italic === italic) ?? fonts.find(f => !f.bold && !f.italic) ?? fonts[0];
  if (!font || !fs.existsSync(font.file)) return null;
  const data = fs.readFileSync(font.file);
  return { bytes: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), synthetic: font.bold !== bold || font.italic !== italic };
});
