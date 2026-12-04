import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { importTdraw, translateCliWarnings } from '../src/io/tdrawImport.ts';

const cli = join(import.meta.dirname, '..', 'vendor', 'tracedraw', 'tracedraw-cli.exe');
const haveCli = existsSync(cli);
const convert = (input: string, bytes: Buffer | string, ext: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'gfx-tdraw-')), source = join(dir, 'entrada' + ext), out = join(dir, 'saida.tdraw');
  try { writeFileSync(source, bytes); execFileSync(cli, ['convert', source, out], { stdio: 'pipe', timeout: 120000 }); return JSON.parse(gunzipSync(readFileSync(out)).toString('utf8')); }
  finally { rmSync(dir, { recursive: true, force: true }); void input; }
};

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100"><rect x="10" y="10" width="80" height="40" fill="#ff0000"/><circle cx="150" cy="50" r="30" fill="#0000ff" stroke="#000000" stroke-width="2"/><path d="M10 80 L90 80 L50 95 Z" fill="#00aa00"/></svg>`;

test('tdraw: SVG simples vira página no tamanho certo, com retângulo, elipse e caminho', { skip: !haveCli }, () => {
  const r = importTdraw(convert('svg', SVG, '.svg'));
  assert.equal(r.pages.length, 1);
  const p = r.pages[0];
  assert.ok(Math.abs(p.width - 200 * 96 / 25.4) < 1, `largura ${p.width}`);
  assert.ok(Math.abs(p.height - 100 * 96 / 25.4) < 1, `altura ${p.height}`);
  assert.ok(p.objects.length >= 3, `objetos: ${p.objects.length}`);
  assert.ok(p.objects.every(o => Number.isFinite(o.x) && Number.isFinite(o.y) && o.width >= 0 && o.height >= 0));
});

test('tdraw: aceita o JSON já lido e só contar páginas não converte objetos', { skip: !haveCli }, () => {
  const data = convert('svg', SVG, '.svg');
  const head = importTdraw(data, { pages: [] });
  assert.equal(head.pages.length, 0);
  assert.equal(head.pageCount, 1);
});

test('tdraw: avisos do conversor são traduzidos', () => {
  const out = translateCliWarnings(['warning: 3 object(s) skipped', 'warning: algo desconhecido']);
  assert.ok(out.some(l => l.includes('3 objeto(s)')));
  assert.ok(out.some(l => l.includes('outro(s) aviso(s)')));
});

// Arquivos reais da Área de Trabalho (só roda onde eles existem).
const desktop = join(process.env.USERPROFILE ?? '', 'Desktop', 'DESKTOP');
const samples = haveCli && existsSync(desktop) ? readdirSync(desktop).filter(f => /\.cdr$/i.test(f) && statSync(join(desktop, f)).size < 40 * 1024 * 1024).slice(0, 8) : [];
for (const name of samples) {
  test(`tdraw: CDR real "${name}" abre com páginas, camadas e objetos válidos`, () => {
    const r = importTdraw(convert(name, readFileSync(join(desktop, name)), '.cdr'));
    assert.ok(r.pages.length >= 1, 'sem páginas');
    const layerIds = new Set(r.layers.map(l => l.id));
    for (const p of r.pages) {
      assert.ok(p.width > 0 && p.height > 0, 'página sem tamanho');
      const ids = new Set(p.objects.map(o => o.id));
      assert.equal(ids.size, p.objects.length, 'ids repetidos');
      for (const o of p.objects) {
        assert.ok(Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.width) && Number.isFinite(o.height), `objeto ${o.type} com medida inválida`);
        if (o.layer) assert.ok(layerIds.has(o.layer), 'camada inexistente');
        if (o.clipParent) assert.ok(ids.has(o.clipParent), 'PowerClip sem quadro');
      }
    }
  });
}
