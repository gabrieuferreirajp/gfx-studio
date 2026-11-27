# GFX Studio — falhas encontradas no uso real (para melhorar depois)

Lista de problemas observados usando o GFX Studio em trabalhos do dia a dia.
Cada item diz o que aconteceu, com qual arquivo e o que se espera.

## 25/11/2026 — Declarações da VF Comercial (CDR feitos no CorelDRAW 2026)

Arquivos de teste: `Desktop\VF Comercial\Arquivos antigos (endereço Manoel Luiz)\CDR com endereço antigo\*.cdr`
(textos vindos de PDF colado no Corel, em vários pedaços por linha; Calibri e Arial).

1. **Abrir CDR: espaços entre palavras somem.** "nos termos do inciso I do art. 63" chega como
   "nostermos doincisoI doart.63". Acontece já na conversão do Inkscape/libcdr (testado direto com
   `resources\inkscape\bin\inkscape.com arquivo.cdr --export-type=png`).
2. **Abrir CDR: caracteres especiais trocados.** "Nº" vira "Nş"; o "ª" e vírgulas pequenas ficam
   deslocados da linha.
3. **Abrir CDR: negrito dos títulos se perde** (títulos em Arial Bold chegam normais).
4. **Abrir CDR: só a 1ª página.** CDR com 4 e 9 páginas abre só a primeira (`convertToSvg` só passa
   `--pages` para PDF; com CDR o Inkscape ignora `--pages=2`). Esperado: perguntar as páginas, como no PDF.
5. **Abrir PDF exportado pelo Corel: some o par "ti".** O Corel grava a ligadura "ti" sem o código de
   letra; o texto importado fica "parcipação", "Constuição", "efevo". Esperado: reconhecer a ligadura
   (ou manter o desenho da letra) para não imprimir a palavra errada.
6. **Abrir PDF: imagens de fundo (papel timbrado) não aparecem** na conversão para SVG pelo Inkscape
   (cabeçalho e rodapé, que são bitmaps PNG no PDF).

Contorno usado na hora: as declarações foram refeitas em Word (python-docx) e o PDF saiu pelo Word.
