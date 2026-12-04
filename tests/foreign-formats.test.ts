import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { importTdraw } from '../src/io/tdrawImport.ts';
import { externalKind } from '../src/io/externalKinds.ts';

const cli = join(import.meta.dirname, '..', 'vendor', 'tracedraw', 'tracedraw-cli.exe');
const haveCli = existsSync(cli);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100"><rect x="10" y="10" width="80" height="40" fill="#ff0000"/><circle cx="150" cy="50" r="30" fill="#0000ff"/><path d="M10 80 L90 80 L50 95 Z" fill="#00aa00"/><text x="100" y="20" font-size="10" font-family="Arial">Placa 01</text></svg>';
const dir = haveCli ? mkdtempSync(join(tmpdir(), 'gfx-formats-')) : '';
const convert = (from: string, to: string) => execFileSync(cli, ['convert', from, to], { stdio: 'pipe', timeout: 120000 });
const open = (file: string) => { const out = join(dir, 'saida-' + Math.random().toString(36).slice(2) + '.tdraw'); convert(file, out); return importTdraw(JSON.parse(gunzipSync(readFileSync(out)).toString('utf8'))); };
test.after(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

test('formatos: o GFX reconhece as extensões novas (e continua recusando as desconhecidas)', () => {
  for (const ext of ['plt', 'emf', 'wmf', 'psd', 'cmx', 'ps', 'prn', 'docx', 'rtf', 'txt', 'cdr', 'pdf', 'dwg']) assert.equal(externalKind('arquivo.' + ext.toUpperCase()), ext);
  assert.equal(externalKind('arquivo.xyz'), null);
  assert.equal(externalKind('arquivo.gfxs'), null);
});

if (haveCli) {
  writeFileSync(join(dir, 'base.svg'), SVG);
  const widthMm = (px: number) => px / 96 * 25.4;
  for (const ext of ['plt', 'emf', 'wmf', 'psd', 'ps', 'prn']) {
    test(`formatos: ${ext.toUpperCase()} gerado de um desenho abre com objetos e no tamanho certo`, () => {
      const file = join(dir, 'amostra.' + ext); convert(join(dir, 'base.svg'), file);
      const r = open(file), objects = r.pages.flatMap(p => p.objects);
      assert.equal(r.pages.length, 1);
      assert.ok(objects.length >= 1, 'sem objetos');
      assert.ok(Math.abs(widthMm(r.pages[0].width) - 200) < 15 && Math.abs(widthMm(r.pages[0].height) - 100) < 5, `página ${widthMm(r.pages[0].width)} x ${widthMm(r.pages[0].height)} mm`);
      assert.ok(objects.every(o => Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.width) && Number.isFinite(o.height)));
    });
  }
  test('formatos: EMF e WMF mantêm o texto editável', () => {
    for (const ext of ['emf', 'wmf']) { const file = join(dir, 'amostra.' + ext); if (!existsSync(file)) convert(join(dir, 'base.svg'), file); assert.ok(open(file).pages.flatMap(p => p.objects).some(o => o.type === 'text'), ext); }
  });
  test('formatos: PSD vira um bitmap; TXT e RTF viram texto editável', () => {
    assert.ok(open(join(dir, 'amostra.psd')).pages.flatMap(p => p.objects).some(o => o.type === 'image'));
    writeFileSync(join(dir, 'texto.txt'), 'PLACA DE IDENTIFICAÇÃO\nPainel 01 – 380 V\n');
    const txt = open(join(dir, 'texto.txt')).pages.flatMap(p => p.objects).find(o => o.type === 'text');
    assert.ok(txt && /PLACA DE IDENTIFICAÇÃO/.test(txt.text ?? ''), 'texto do TXT');
    writeFileSync(join(dir, 'texto.rtf'), '{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0 Arial;}}\\f0\\fs40 PLACA\\par Painel 01\\par}');
    assert.ok(open(join(dir, 'texto.rtf')).pages.flatMap(p => p.objects).some(o => o.type === 'text' && /PLACA/.test(o.text ?? '')), 'texto do RTF');
  });
  test('formatos: arquivo corrompido dá erro (e não um documento vazio)', () => {
    writeFileSync(join(dir, 'ruim.plt'), 'isto não é HPGL de verdade \u0000\u0001');
    let failed = false; try { const r = open(join(dir, 'ruim.plt')); failed = r.pages.flatMap(p => p.objects).length === 0; } catch { failed = true; }
    assert.ok(failed);
  });
}
