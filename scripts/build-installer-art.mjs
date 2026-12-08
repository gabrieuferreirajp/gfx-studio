// Gera as imagens do instalador NSIS na identidade "vidro escuro" do GFX Studio (preto e prata em vidro, brilho âmbar):
// build/installerSidebar.bmp e build/uninstallerSidebar.bmp (164×314, telas de boas-vindas e conclusão) e
// build/installerHeader.bmp (150×57, faixa das demais telas). O NSIS só aceita BMP de 24 bits.
import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const icon = 'data:image/png;base64,' + readFileSync(new URL('../build/icon.png', import.meta.url)).toString('base64');
const font = "font-family='Segoe UI, Arial, sans-serif'";

function sidebar(subtitle) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d1d20"/><stop offset="0.6" stop-color="#0b0b0c"/><stop offset="1" stop-color="#050506"/></linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.32" r="0.55"><stop offset="0" stop-color="#ffffff" stop-opacity="0.10"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
    <radialGradient id="amber" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#e7a15e" stop-opacity="0.55"/><stop offset="1" stop-color="#e7a15e" stop-opacity="0"/></radialGradient>
    <linearGradient id="line" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#e7a15e" stop-opacity="0"/><stop offset="0.5" stop-color="#f0b373"/><stop offset="1" stop-color="#e7a15e" stop-opacity="0"/></linearGradient>
    <linearGradient id="silver" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#b9b9c1"/></linearGradient>
    <filter id="blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10"/></filter>
  </defs>
  <rect width="164" height="314" fill="url(#bg)"/>
  <rect width="164" height="314" fill="url(#glow)"/>
  <ellipse cx="140" cy="292" rx="70" ry="34" fill="url(#amber)" filter="url(#blur)"/>
  <rect x="0.5" y="0.5" width="163" height="313" fill="none" stroke="#ffffff" stroke-opacity="0.06"/>
  <image href="${icon}" x="30" y="34" width="104" height="104"/>
  <text x="82" y="170" text-anchor="middle" ${font} font-size="22" font-weight="600" fill="url(#silver)" letter-spacing="0.5">GFX Studio</text>
  <rect x="42" y="182" width="80" height="1.5" fill="url(#line)"/>
  <text x="82" y="204" text-anchor="middle" ${font} font-size="10.5" fill="#a8a8b0">${subtitle}</text>
</svg>`;
}
const header = `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="57" viewBox="0 0 150 57">
  <rect width="150" height="57" fill="#ffffff"/>
  <image href="${icon}" x="8" y="6" width="45" height="45"/>
  <text x="58" y="32" ${font} font-size="16" font-weight="600" fill="#141416">GFX Studio</text>
  <rect x="58" y="38" width="30" height="2" rx="1" fill="#d08a47"/>
</svg>`;

/** PNG renderizado → BMP de 24 bits (linhas de baixo para cima, alinhadas em 4 bytes). */
function bmp(svg) {
  const image = new Resvg(svg, { font: { loadSystemFonts: true } }).render(), { width, height } = image, rgba = image.pixels;
  const row = Math.ceil(width * 3 / 4) * 4, size = 54 + row * height, out = Buffer.alloc(size);
  out.write('BM', 0); out.writeUInt32LE(size, 2); out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14); out.writeInt32LE(width, 18); out.writeInt32LE(height, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * height, 34); out.writeInt32LE(2835, 38); out.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const s = (y * width + x) * 4, a = rgba[s + 3] / 255, d = 54 + (height - 1 - y) * row + x * 3;
    // Fundo branco onde houver transparência.
    out[d] = Math.round(rgba[s + 2] * a + 255 * (1 - a)); out[d + 1] = Math.round(rgba[s + 1] * a + 255 * (1 - a)); out[d + 2] = Math.round(rgba[s] * a + 255 * (1 - a));
  }
  return { data: out, png: image.asPng() };
}
const files = [['installerSidebar', sidebar('Editor vetorial profissional')], ['uninstallerSidebar', sidebar('Obrigado por usar o GFX Studio')], ['installerHeader', header]];
for (const [name, svg] of files) {
  const { data, png } = bmp(svg);
  writeFileSync(new URL(`../build/${name}.bmp`, import.meta.url), data);
  writeFileSync(new URL(`../build/${name}.png`, import.meta.url), png); // só para conferência
}
console.log('Imagens do instalador geradas em build/ (installerSidebar, uninstallerSidebar, installerHeader).');
