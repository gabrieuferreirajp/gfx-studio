# Continuar o GFX Studio — resumo atual (versão 0.36.0, 08/12/2026)

Detalhe de cada versão e das rodadas antigas: `docs/HISTORICO-DE-VERSOES.md`. Regras do projeto: `CLAUDE.md`.

## Como continuar
Abra a pasta no Claude Code e peça para ler `CLAUDE.md` e este arquivo. Não recrie o projeto. Em outro computador: copie a pasta (sem `node_modules`, `release`, `vendor`) e rode `npm.cmd ci`; `vendor/` é gerado por `npm.cmd run vendor`.

## Estado
- Editor vetorial offline para Windows (Vite + React 19 + TypeScript + SVG; Electron 38 no app instalado). Interface no padrão CorelDRAW, com Camadas/Pincel/Desfoque/Ruído no estilo Photoshop.
- Formatos: abre `.gfxs`/`.vectorstudio`, SVG, CDR, PDF, AI, EPS, DXF, DWG; exporta PDF, SVG, EPS, DXF, DWG, PLT, CDR, PNG, JPG, WebP.
- Verificação de 30/11/2026: 247 testes passam, compilação ok, `npm run lint` com 0 erros (12 avisos de estilo), `npm run smoke` (app Electron de verdade) tudo certo.

## Mapa do código
- `src/document` modelo e arquivo do projeto · `src/geometry` formas, nós, booleanas (worker Paper.js) · `src/io` importar/exportar · `src/bitmap` bitmaps (rastrear, desfoque, ruído, fundo) · `src/text` · `src/components` canvas e ferramentas · `src/workspace` interface Corel · `src/state` estado, histórico, backup.
- `electron/main.cjs` janela, protocolo `app://`, abrir/salvar, impressão · `electron/fonts.cjs` fontes do Windows · `electron/converters.cjs` Inkscape, tracedraw (CDR), LibreDWG (DWG), IA de fundo · `electron/backup.cjs` backup automático · `electron/preload.cjs` ponte para a interface.

## Decisões da auditoria de 30/11/2026 (valem daqui para frente)
- **CDR/PDF/AI/EPS abrem pelo formato .tdraw do TraceDraw** (`electron/converters.cjs` `toTdraw` → gzip → `src/io/importDocument.ts` `openViaTdraw` → `src/io/tdrawImport.ts`): texto editável com fonte e peso, todas as páginas (cada uma no seu tamanho, `DocumentPage.width/height`), camadas com nome, degradês e transparências. Se falhar, vale o caminho antigo tracedraw → PDF → Inkscape → SVG (a 1ª página só, se nem o tracedraw responder).
- **Segurança do Electron:** política de conteúdo (CSP) no `main.cjs`; só o worker `boolean.worker` pode usar `eval` (Paper.js precisa). Qualquer biblioteca nova que use `eval`/scripts de fora será bloqueada: teste com `npm run smoke`. Permissões do navegador negadas, exceto área de transferência. Caminhos de arquivo pedidos pela interface: só locais e de formato conhecido (nunca `\\servidor`).
- **Não reformatar o código em massa:** o estilo é compacto de propósito. O ESLint não mexe em formatação.
- **Arquivos grandes** (`Canvas.tsx`, `EditorContext.tsx`, `usePaintBrush.tsx`): dividir só quando houver mudança neles.
- **Commits pequenos**, um assunto por commit. Sem `Co-Authored-By` do Claude (preferência do usuário).
- Arquivos com “(1)”, “(2)” no nome são cópias de download e ficam fora do git (`.gitignore`); eram todos vazios.

## Ferramentas no estilo do TraceDraw (ramo melhorias/estilo-tracedraw)
- Contorno e Linha de corte usam o motor `src/geometry/offsetGeometry.ts` (sem Paper.js, curvas lisas). Linha de corte: `src/geometry/cutLine.ts` + `src/workspace/CutLineDialog.tsx` (Ferramentas › Linha de corte), cor especial CutContour.
- Construtor de formas (`shapeBuilder.ts`, `useShapeBuilder.tsx`), ferramenta Forma completa, Faca/Borracha (`cutGeometry.ts`), modo preto e branco com pontilhado (`OneBitDialog.tsx`), banner com bainha e ilhós (`banner.ts`), desempenho de seleção/zoom (`tests/performance.test.ts`).
- Encaixe de pontos em objetos (`src/geometry/pointSnap.ts`, `src/components/SnapMarker.tsx`, `point()` do `Canvas.tsx`): nó, quadrante, interseção, meio, centro, borda e página, com marcador, ímã (captura 10 px, solta 16 px) e guias de alinhamento; vale para desenhar e editar nós (Alt desliga; "Alinhar a › Objetos" liga/desliga). Não cobre ainda tangente/perpendicular nem as alças de redimensionar.
- Estrutura de arame (Shift+F9) e Desenhar atrás (botão na barra das ferramentas de desenho e Objeto › Desenhar atrás) valem só na sessão (`wireframe`/`drawBehind` em `layout.ts`, não salvos). Selecionar iguais, Inverter seleção e grupos 0–9 (Ctrl+número guarda, número seleciona, duas vezes enquadra, Alt soma; só na memória da sessão): `src/document/selectionTools.ts`.
- O `smoke` só roda com o caminho do projeto entre aspas (a pasta agora é `GFX STUDIO`, com espaço).

## Pendências conhecidas
- `MELHORIAS-PENDENTES.md`: texto de CDR/PDF do Corel (ligadura “ti” some em PDF; imagens de fundo de PDF; aviso “Couldn't parse text in PDF from UTF16” do Inkscape ainda sem análise). Itens de CDR 1–4 foram resolvidos pelo caminho tracedraw (conferir no uso).
- Electron 38 está abaixo da versão corrigida (avisos de macOS/Linux/iframes; risco baixo aqui). Atualizar exige testar o app instalado. `npm audit` das ferramentas de build (electron-builder, tar) não afeta o instalador.
- O `smoke` não cobre impressão, importação de imagem e a interface com mouse/teclado.

## Comandos (PowerShell)
```powershell
npm.cmd test            # testes de lógica
npm.cmd run lint        # verificador de código
npm.cmd run build       # compilação
npm.cmd run smoke       # abre o Electron de verdade e confere arquivos, conversores e segurança
node tests/electron-smoke.mjs "C:\caminho\arquivo.cdr"   # inclui o teste de CDR com várias páginas
npm.cmd run desktop     # testa o app sem instalar
npm.cmd run dist        # gera release\GFX-Studio-Setup-<versão>.exe (apagar os instaladores antigos)
```

- **Caixa do texto artístico = contorno das letras** (`src/text/textInk.ts`, usada por `localBox` em `objectTransforms.ts`): seleção, alinhamento, tamanho/posição e encaixe usam a caixa justa (topo das maiúsculas até a base, com g/p/y descendo), medida pelo canvas do navegador; nos testes vale uma aproximação fixa. Texto de parágrafo (quadro) e texto em caminho mantêm a própria caixa.

- **Formatos que abrem pelo tracedraw-cli** (`src/io/externalKinds.ts`, `electron/main.cjs` `FOREIGN`, `converters.cjs` `TDRAW_INPUTS`): CDR, PDF, AI, EPS e também PLT (HPGL), EMF, WMF, PSD, CMX, PS, PRN, DOCX, RTF e TXT. Abrir (menu, recentes, arrastar) devolve `kind: 'foreign'` com os bytes; a janela chama `openExternal` → `openViaTdraw`, com o Inkscape de reserva só para CDR/PDF/AI/EPS. Antes de 0.32 o menu Abrir e o arrastar ainda usavam o caminho antigo (PDF/Inkscape): só Importar usava o leitor novo.
- **Recuperação só após fechamento inesperado:** `electron/main.cjs` cria `em-uso.lock` na pasta de dados ao abrir e apaga ao sair (`will-quit`); se ele já existe ao abrir, `previousCrash` é verdadeiro e o `RecoveryDialog` abre sozinho. Arquivo › Recuperar documentos… abre quando o usuário quiser. Recentes da tela de boas-vindas têm um x (`forgetRecent`). Itens selecionados usam as cores `--sel-bg/--sel-line/--sel-fg` (tom sobre tom) no fim de `src/apple.css`.
- **Miniaturas no Explorador** (`build/thumbs/GfxThumbnail.cs`, registrado por `build/installer.nsh`; compilar com `node scripts/build-thumbnail.mjs` antes do `dist`): `.gfxs`/`.vectorstudio` pela prévia JPEG no início do JSON; `.cdr` (X4 em diante, ZIP) pela `previews/thumbnail.png` que o CorelDRAW grava. A chave do usuário em `SystemFileAssociations\.cdr` passa na frente da miniatura do TraceDraw (registrada na máquina). CDR antigo (RIFF, antes do X4) ainda sem miniatura.
- **.cdr abre no GFX Studio pelo duplo clique** (associação `cdr` em `package.json` › `fileAssociations`; o instalador guarda a associação anterior e a devolve ao desinstalar). Arquivo que não é projeto chega do Windows sem `content` em `vs:open-file` e a janela abre pelo mesmo caminho do Abrir recente (`useProjectFiles.ts`).

## Versão 0.34.0 (08/12/2026)
- **Cores RGB/CMYK:** cor sem `fillCmyk`/`strokeCmyk` é RGB e aparece como `R:G:B` na barra de status (`colorLabel` em `ColorPicker.tsx`); com `trackCmyk` (F11 e F12) a caixa abre no modelo da cor e trocar CMYK↔RGB converte a cor.
- **F12 desorganizado** era a classe `.pen-group` dentro da regra de controles segmentados do `apple.css` (virava uma linha só). Removida dali.
- **Exportar** (`ExportDialog.tsx`): prévia ao vivo feita pelo mesmo código da exportação, zoom/arrastar, largura/altura em px ligadas à resolução, tamanho do arquivo, escala de cinza (`rasterize(..., grayscale)`).
- **Ferramenta Forma, botão direito:** trecho → Excluir este trecho (`deleteSegment`), Quebrar a curva aqui; nó → Juntar/Ligar com reta (2 pontas marcadas), Fechar curva, Quebrar curva no nó.
- **Degradê no estilo do Photoshop:** ferramenta `gradient` (tecla G, `useFillGradientTool.ts`) arrasta do início ao fim (Shift 45°), linear/radial/refletido, inverter, opacidade; `GradientEditor.tsx` com pontos de opacidade em cima e de cor embaixo (`gradientStops.ts` separa e junta); o F11 usa o mesmo editor. Ângulo e Losango do Photoshop e os losangos de ponto médio não existem (o SVG não tem esses tipos).
- **Converter contorno em objeto (Ctrl+Shift+Q)** agora usa o motor `offsetGeometry` (`strokeRegion`): respeita pontas, cantos, tracejado e posição dentro/fora; antes usava círculos no Paper.js + `simplify`, que arredondava as pontas e afinava a forma.
- **0.34.1:** `ringsToCommands` com uma só emenda (um canto vivo, ex.: traço com ponta redonda de um lado) fazia a forma sumir no Ctrl+Shift+Q; agora acrescenta emendas suaves. Teste em `tests/outline-shape.test.ts`.

## Versão 0.35.0 (08/12/2026) — identidade "vidro escuro"
- Ícone `public/icon.svg` agora é vetorial (antes era um PNG embutido): base preta de vidro, camadas foscas e pena de vidro com reflexo âmbar. `npm run icon` gera os .png/.ico.
- Cores: bloco "Identidade visual vidro escuro" no fim de `src/apple.css` (âmbar `--amber #e7a15e`; botão principal em vidro preto/prata; menus com brilho suave no item). Tema escuro é o padrão de instalações novas (`layout.ts`).
- Instalador: `scripts/build-installer-art.mjs` (barra lateral escura, faixa clara) e `build/installer.nsh` (`customWelcomePage` com tela de boas-vindas e textos da conclusão).
- **0.35.1:** na ferramenta Forma, soltar uma ponta solta a até 8 px de outra ponta solta junta as duas (`autoJoin` em `useNodeEditing.ts`, mesmo passo do Desfazer do arraste).

## Versão 0.36.0 (08/12/2026)
- Ícone: só a pena de vidro, inclinada 45° e ocupando o quadro (`public/icon.svg`); a base escura e as camadas saíram porque o ícone ficava pequeno e confuso na barra de tarefas.
- Apresentação em PDF: `docs/GFX-Studio-Apresentacao.pdf`. Para refazer (com `npm run dev` aberto na porta 5174): `node scripts/presentation/demo-art.ts <clip.txt>`, `npx electron scripts/presentation/capture.cjs <pasta> <clip.txt>` e `npx electron scripts/presentation/build-pdf.cjs <pasta> docs\GFX-Studio-Apresentacao.pdf`.
- `npm run lint` (eslint .) acusa milhares de erros vindos de `.claude/worktrees`; o código do programa (`npx eslint src electron scripts`) está limpo.
