; Miniaturas dos projetos (.gfxs e .vectorstudio) e dos .cdr no Explorador do Windows: registra o provedor
; resources\thumbs\GfxThumbnail.dll (COM do .NET Framework 4, que já vem no Windows). Ver build/thumbs/GfxThumbnail.cs.
!include "WordFunc.nsh"
!define GFX_THUMB_CLSID "{361a5dd4-1f6c-4336-9e32-cd4d9f01174c}"
!define GFX_THUMB_IID "{e357fccd-a995-4576-b01f-234630154e96}"

; Identidade visual do instalador: tela de boas-vindas própria (o modelo do electron-builder não tem) e textos
; de conclusão. As imagens (vidro escuro, brilho âmbar) vêm de scripts/build-installer-art.mjs.
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Bem-vindo ao GFX Studio ${VERSION}"
  !define MUI_WELCOMEPAGE_TEXT "Editor vetorial para o dia a dia: desenho, curvas, degradês, arquivos CDR e PDF, corte e impressão.$\r$\n$\r$\nSe uma versão anterior estiver instalada, ela será atualizada e seus desenhos e preferências continuam onde estão.$\r$\n$\r$\nClique em Avançar para continuar."
  !insertmacro MUI_PAGE_WELCOME
!macroend
!ifndef BUILD_UNINSTALLER
  !define MUI_FINISHPAGE_TITLE "GFX Studio pronto para usar"
  !define MUI_FINISHPAGE_TEXT "A instalação terminou. O atalho está na Área de Trabalho e no menu Iniciar."
!endif

!macro customInstall
  ${WordReplace} "$INSTDIR\resources\thumbs\GfxThumbnail.dll" "\" "/" "+" $R0
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}" "" "GFX Studio - miniaturas"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32" "" "mscoree.dll"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32" "ThreadingModel" "Both"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32" "Class" "GfxThumbnail.Provider"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32" "Assembly" "GfxThumbnail, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32" "RuntimeVersion" "v4.0.30319"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32" "CodeBase" "file:///$R0"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32\1.0.0.0" "Class" "GfxThumbnail.Provider"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32\1.0.0.0" "Assembly" "GfxThumbnail, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32\1.0.0.0" "RuntimeVersion" "v4.0.30319"
  WriteRegStr SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}\InprocServer32\1.0.0.0" "CodeBase" "file:///$R0"
  WriteRegStr SHCTX "Software\Classes\.gfxs\ShellEx\${GFX_THUMB_IID}" "" "${GFX_THUMB_CLSID}"
  WriteRegStr SHCTX "Software\Classes\.vectorstudio\ShellEx\${GFX_THUMB_IID}" "" "${GFX_THUMB_CLSID}"
  ; .cdr: a prévia que o CorelDRAW grava dentro do arquivo. A chave em SystemFileAssociations do usuário passa
  ; na frente da mesma chave da máquina (onde o TraceDraw registra a miniatura dele).
  WriteRegStr SHCTX "Software\Classes\.cdr\ShellEx\${GFX_THUMB_IID}" "" "${GFX_THUMB_CLSID}"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.cdr\ShellEx\${GFX_THUMB_IID}" "" "${GFX_THUMB_CLSID}"
  ; Avisa o Explorador para recarregar associações e miniaturas.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  DeleteRegKey SHCTX "Software\Classes\.gfxs\ShellEx\${GFX_THUMB_IID}"
  DeleteRegKey SHCTX "Software\Classes\.vectorstudio\ShellEx\${GFX_THUMB_IID}"
  DeleteRegKey SHCTX "Software\Classes\.cdr\ShellEx\${GFX_THUMB_IID}"
  DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\.cdr\ShellEx\${GFX_THUMB_IID}"
  DeleteRegKey SHCTX "Software\Classes\CLSID\${GFX_THUMB_CLSID}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
