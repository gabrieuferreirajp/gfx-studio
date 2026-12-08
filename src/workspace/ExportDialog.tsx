import {useEffect,useMemo,useRef,useState} from 'react';
import {ZoomIn,ZoomOut} from 'lucide-react';
import {MM_PER_PX} from '../document/units';
import {useEditor} from '../state/EditorContext';
import {browserMeasure} from '../text/textMeasure';
import {desktop} from '../io/desktop';
import {activePage,pageList,pageSize,parsePageRange} from '../document/pages';
import {exportScene,formatInfo,toDwgScript,toDxf,toEps,toPdf,toPdfPages,toPlt,toSvg,transparencyNote,type ExportArea,type ExportFormat,type RasterImage,type Scene} from '../io/exporters';
const raster=(f:ExportFormat)=>f==='png'||f==='jpg'||f==='webp';
function download(data:BlobPart,name:string,mime:string){
 const url=URL.createObjectURL(new Blob([data],{type:mime})),a=window.document.createElement('a');
 a.href=url;a.download=name;window.document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function loadImage(src:string){return new Promise<HTMLImageElement>((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('Não foi possível renderizar a imagem.'));image.src=src;});}
const measure=()=>browserMeasure;
async function jpegImages(scene:Scene){
 const images=new Map<string,RasterImage>();
 for(const o of scene.objects.filter(o=>o.type==='image'&&o.src)){
  const image=await loadImage(o.src!),canvas=window.document.createElement('canvas');
  canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const context=canvas.getContext('2d')!;context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0);
  const base64=canvas.toDataURL('image/jpeg',0.92).split(',')[1];images.set(o.id,{jpeg:Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),width:canvas.width,height:canvas.height});
 }
 return images;
}
export async function rasterize(scene:Scene,format:'png'|'jpg'|'webp',dpi:number,transparent:boolean,quality:number,grayscale=false){
 const scale=dpi/96,width=Math.max(1,Math.round(scene.area.width*scale)),height=Math.max(1,Math.round(scene.area.height*scale));
 if(width*height>100_000_000||width>16000||height>16000)throw new Error('Resolução alta demais para esta área. Reduza o DPI.');
 const url=URL.createObjectURL(new Blob([toSvg(scene,browserMeasure,format==='jpg'||!transparent?'#ffffff':undefined)],{type:'image/svg+xml'}));
 try{
  const image=await loadImage(url),canvas=window.document.createElement('canvas');canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d')!;if(format==='jpg'||!transparent){context.fillStyle='#fff';context.fillRect(0,0,width,height);}
  if(grayscale)context.filter='grayscale(1)';context.drawImage(image,0,0,width,height);
  return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('O navegador não gerou o arquivo.')),formatInfo[format].mime,quality));
 }finally{URL.revokeObjectURL(url);}
}
const PREFS='vectorstudio.export';
/** Última exportação: formato, resolução, fundo e qualidade voltam na próxima vez (como no CorelDRAW). */
function lastExport(){try{const raw=JSON.parse(localStorage.getItem(PREFS)??'{}');return{format:raw.format in formatInfo&&(raw.format!=='dwg'||desktop?.exportDwg)&&(raw.format!=='cdr'||desktop?.exportCdr)?raw.format as ExportFormat:'pdf' as ExportFormat,dpi:typeof raw.dpi==='number'&&raw.dpi>=10&&raw.dpi<=1200?raw.dpi as number:300,grayscale:raw.grayscale===true,transparent:raw.transparent!==false,quality:Number.isInteger(raw.quality)&&raw.quality>=10&&raw.quality<=100?raw.quality as number:90,cdrVersion:Number.isInteger(raw.cdrVersion)&&raw.cdrVersion>=7&&raw.cdrVersion<=27?raw.cdrVersion as number:17};}catch{return{format:'pdf' as ExportFormat,dpi:300,transparent:true,quality:90,cdrVersion:17,grayscale:false};}}
// Versões do CorelDRAW (número interno do formato .cdr). Uma versão antiga abre em todos os Corel mais novos.
const cdrVersions:[number,string][]=[[27,'CorelDRAW 2026'],[26,'CorelDRAW 2025'],[25,'CorelDRAW 2024'],[24,'CorelDRAW 2022'],[23,'CorelDRAW 2021'],[22,'CorelDRAW 2020'],[21,'CorelDRAW 2019'],[20,'CorelDRAW 2018'],[19,'CorelDRAW 2017'],[18,'CorelDRAW X8'],[17,'CorelDRAW X7'],[16,'CorelDRAW X6'],[15,'CorelDRAW X5'],[14,'CorelDRAW X4'],[13,'CorelDRAW X3'],[12,'CorelDRAW 12'],[11,'CorelDRAW 11'],[10,'CorelDRAW 10'],[9,'CorelDRAW 9'],[8,'CorelDRAW 8'],[7,'CorelDRAW 7']];
export function ExportDialog({close}:{close:()=>void}){
 const [last]=useState(lastExport);
 const {document,selectedIds,setMessage}=useEditor(),ref=useRef<HTMLDialogElement>(null);
 const [format,setFormat]=useState<ExportFormat>(last.format),[area,setArea]=useState<ExportArea>(selectedIds.length?'selection':'page');
 const [dpi,setDpi]=useState(last.dpi),[transparent,setTransparent]=useState(last.transparent),[quality,setQuality]=useState(last.quality),[cdrVersion,setCdrVersion]=useState(last.cdrVersion),[grayscale,setGrayscale]=useState(last.grayscale),[busy,setBusy]=useState(false),[error,setError]=useState('');
 // Documento com várias páginas: exportar a atual, todas ou as escolhidas (PDF sai num arquivo só; os outros formatos, um arquivo por página).
 const allPages=pageList(document),[pagesMode,setPagesMode]=useState<'current'|'all'|'range'>('current'),[pagesText,setPagesText]=useState(`1-${allPages.length}`);
 const multi=allPages.length>1&&area!=='selection';
 const chosenPages=!multi||pagesMode==='current'?[activePage(document)+1]:pagesMode==='all'?allPages.map((_,i)=>i+1):parsePageRange(pagesText,allPages.length);
 const sceneOf=(page:number)=>multi?exportScene({...document,artboard:pageSize(document,page-1),objects:allPages[page-1].objects},area,[]):exportScene(document,area,selectedIds);
 useEffect(()=>{ref.current?.showModal();},[]);
 // Prévia ao vivo (como a janela Exportar do CorelDRAW): a 1ª página escolhida, com as mesmas opções do arquivo final.
 const isRaster=raster(format),previewPage=chosenPages[0]??activePage(document)+1;
 const scene=useMemo(()=>{try{return sceneOf(previewPage);}catch{return null;}},[document,area,selectedIds,previewPage,multi]); // eslint-disable-line react-hooks/exhaustive-deps
 const pxW=scene?Math.max(1,Math.round(scene.area.width*dpi/96)):0,pxH=scene?Math.max(1,Math.round(scene.area.height*dpi/96)):0;
 const preview=usePreview(scene,format,dpi,transparent,quality,grayscale);
 const [zoom,setZoom]=useState<'fit'|number>('fit'),view=useRef<HTMLDivElement>(null);
 /** Largura ou altura em pixels: muda a resolução, com a proporção travada (CorelDRAW). */
 const setSize=(side:'w'|'h',value:number)=>{if(!scene||!(value>0))return;const next=value*96/(side==='w'?scene.area.width:scene.area.height);setDpi(Math.max(10,Math.min(1200,Math.round(next*100)/100)));};
 /** Arrastar a prévia com o mouse para ver outra parte (com zoom). */
 function pan(e:React.PointerEvent<HTMLDivElement>){
  const el=view.current;if(!el||e.button!==0)return;const x=e.clientX,y=e.clientY,l=el.scrollLeft,t=el.scrollTop;el.setPointerCapture(e.pointerId);
  const move=(m:PointerEvent)=>{el.scrollLeft=l-(m.clientX-x);el.scrollTop=t-(m.clientY-y);},up=()=>{el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',up);};
  el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);
 }
 const baseW=preview.width,baseH=preview.height;
 const zoomBy=(f:number)=>{const img=view.current?.querySelector('img');const current=zoom==='fit'?(img&&baseW?img.clientWidth/baseW:1):zoom;setZoom(Math.max(0.05,Math.min(16,current*f)));};
 const mm=(px:number)=>(px*MM_PER_PX).toLocaleString('pt-BR',{maximumFractionDigits:1});
 /** Exporta uma cena num arquivo (usado nas páginas extras). */
 async function exportOne(scene:Scene,name:string){
  const mime=formatInfo[format].mime;
  if(format==='svg')download(toSvg(scene,measure()),name,mime);
  else if(format==='pdf')download(toPdf(scene,await jpegImages(scene),measure()) as BlobPart,name,mime);
  else if(format==='eps')download(toEps(scene,measure()),name,mime);
  else if(format==='dxf')download(toDxf(scene),name,mime);
  else if(format==='plt')download(toPlt(scene),name,mime);
  else if(format==='dwg'){if(!desktop?.exportDwg)throw new Error('Exportar DWG só funciona no GFX Studio instalado.');const r=await desktop.exportDwg(toDwgScript(scene).script);if(!r.ok)throw new Error(r.error);download(r.dwg as BlobPart,name,mime);}
  else if(format==='cdr'){if(!desktop?.exportCdr)throw new Error('Salvar como CDR só funciona no GFX Studio instalado.');const r=await desktop.exportCdr(toSvg(scene,measure()),cdrVersion);if(!r.ok)throw new Error(r.error);download(r.cdr as BlobPart,name,mime);}
  else download(await rasterize(scene,format as 'png'|'jpg'|'webp',dpi,transparent,quality/100,grayscale),name,mime);
 }
 async function run(){
  setBusy(true);setError('');
  try{
   if(!chosenPages.length)throw new Error('Nenhuma página válida (ex.: 1-3, 5).');
   const base=document.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_')||'Desenho',mime=formatInfo[format].mime;
   if(format==='pdf'&&chosenPages.length>1){
    const scenes=chosenPages.map(sceneOf),pages=[];for(const sc of scenes)pages.push({scene:sc,images:await jpegImages(sc)});
    download(toPdfPages(pages,measure()) as BlobPart,`${base}.pdf`,mime);
    try{localStorage.setItem(PREFS,JSON.stringify({format,dpi,transparent,quality,cdrVersion,grayscale}));}catch{/* preferências indisponíveis */}
    setMessage(`Exportado como PDF com ${chosenPages.length} páginas.`);close();return;
   }
   // Outros formatos: um arquivo por página escolhida (nome-p2.png…).
   for(const page of chosenPages.slice(1))await exportOne(sceneOf(page),`${base}-p${page}.${formatInfo[format].extension}`);
   const scene=sceneOf(chosenPages[0]),name=chosenPages.length>1?`${base}-p${chosenPages[0]}.${formatInfo[format].extension}`:`${base}.${formatInfo[format].extension}`;
   if(format==='svg')download(toSvg(scene,measure()),name,mime);
   else if(format==='pdf')download(toPdf(scene,await jpegImages(scene),measure()) as BlobPart,name,mime);
   else if(format==='eps')download(toEps(scene,measure()),name,mime);
   else if(format==='dxf')download(toDxf(scene),name,mime);
   else if(format==='dwg'){
    if(!desktop?.exportDwg)throw new Error('Exportar DWG só funciona no GFX Studio instalado.');
    const {script,warnings}=toDwgScript(scene),result=await desktop.exportDwg(script);
    if(!result.ok)throw new Error(result.error);
    download(result.dwg as BlobPart,name,mime);
    if(warnings.length){setMessage(`Exportado como DWG. ${warnings.join(' ')}`);close();return;}
   }
   else if(format==='cdr'){
    if(!desktop?.exportCdr)throw new Error('Salvar como CDR só funciona no GFX Studio instalado.');
    const result=await desktop.exportCdr(toSvg(scene,measure()),cdrVersion);
    if(!result.ok)throw new Error(result.error);
    download(result.cdr as BlobPart,name,mime);
    try{localStorage.setItem(PREFS,JSON.stringify({format,dpi,transparent,quality,cdrVersion,grayscale}));}catch{/* preferências indisponíveis */}
    setMessage(`Salvo como CDR (${cdrVersions.find(v=>v[0]===cdrVersion)?.[1]??cdrVersion}).${result.note?` Aviso do conversor: ${result.note}`:''}`);close();return;
   }
   else if(format==='plt')download(toPlt(scene),name,mime);
   else download(await rasterize(scene,format as 'png'|'jpg'|'webp',dpi,transparent,quality/100,grayscale),name,mime);
   try{localStorage.setItem(PREFS,JSON.stringify({format,dpi,transparent,quality,cdrVersion,grayscale}));}catch{/* preferências indisponíveis */}
   setMessage(desktop?`Exportado como ${formatInfo[format].extension.toUpperCase()}.`:`Exportado como ${formatInfo[format].extension.toUpperCase()}. Confira a pasta de downloads.`);close();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível exportar.');}
  finally{setBusy(false);}
 }
 const notes:Partial<Record<ExportFormat,string>>={cdr:'Arquivo .cdr gerado pelo conversor independente do TraceDraw (código aberto). Escolha a versão do Corel de quem vai abrir: uma versão mais antiga abre em todos os Corel mais novos. Efeitos que o formato não guarda são convertidos em objetos simples.',eps:'Bitmaps não são incluídos no EPS.',dxf:'Curvas convertidas em polilinhas; bitmaps omitidos e PowerClip exportado sem recorte. Abre no AutoCAD.',dwg:'DWG versão 2000 gerado pelo LibreDWG: curvas viram polilinhas, cada cor fica numa camada "COR-n"; bitmaps omitidos e PowerClip sem recorte. Se o AutoCAD recusar o arquivo, use DXF.',plt:'Somente contornos, em milímetros; textos e bitmaps omitidos; PowerClip sem recorte.',pdf:'Vetores e textos editáveis (Helvetica); bitmaps incorporados em JPEG.'};
 const label=formatInfo[format].extension.toUpperCase(),checker=isRaster&&transparent&&format!=='jpg';
 return <dialog ref={ref} className="workspace-settings export-dialog" aria-label="Exportar" onCancel={close} onClose={close}><form method="dialog" onSubmit={e=>{e.preventDefault();void run();}}>
  <h2>Exportar para {label}</h2>
  <div className="export-body">
   <section className="export-preview" aria-label="Prévia da exportação">
    <div className="export-preview-tools">
     <button type="button" className={zoom==='fit'?'active':''} aria-pressed={zoom==='fit'} onClick={()=>setZoom('fit')} title="Mostrar a imagem inteira">Ajustar</button>
     <button type="button" className={zoom===1?'active':''} aria-pressed={zoom===1} onClick={()=>setZoom(1)} title="Tamanho real (1 pixel da imagem = 1 pixel da tela)">100%</button>
     <button type="button" onClick={()=>zoomBy(1/1.5)} aria-label="Diminuir zoom da prévia" title="Diminuir zoom"><ZoomOut size={14}/></button>
     <button type="button" onClick={()=>zoomBy(1.5)} aria-label="Aumentar zoom da prévia" title="Aumentar zoom"><ZoomIn size={14}/></button>
     <span className="export-zoom">{zoom==='fit'?'Ajustado à janela':`${Math.round(zoom*100)}%`}</span>
     {zoom!=='fit'&&<span className="export-preview-hint">Arraste a prévia para mover</span>}
    </div>
    <div ref={view} className={`export-preview-view${checker?' is-transparent':''}${zoom==='fit'?' is-fit':''}`} onPointerDown={pan}>
     {preview.url?<img src={preview.url} alt="Prévia do arquivo exportado" draggable={false} style={zoom==='fit'?undefined:{width:baseW*zoom,height:baseH*zoom}}/>:<span className="export-preview-empty">{preview.error||(scene?'Gerando prévia…':'Nada para exportar nesta área.')}</span>}
     {preview.loading&&preview.url&&<span className="export-preview-busy">Atualizando…</span>}
    </div>
    <div className="export-preview-info" aria-live="polite">
     {scene&&<span>{mm(scene.area.width)} × {mm(scene.area.height)} mm</span>}
     {isRaster&&scene&&<span>{pxW.toLocaleString('pt-BR')} × {pxH.toLocaleString('pt-BR')} px</span>}
     {preview.size!==undefined&&<span>Tamanho do arquivo: <b>{fileSize(preview.size)}</b></span>}
     {preview.estimate&&<span className="muted">Prévia reduzida (imagem grande); o tamanho sai ao exportar.</span>}
     {!isRaster&&format!=='svg'&&<span className="muted">Prévia do desenho; o arquivo {label} segue as observações ao lado.</span>}
    </div>
   </section>
   <section className="export-settings">
    <label className="settings-row">Formato<select value={format} onChange={e=>setFormat(e.target.value as ExportFormat)}>{(Object.keys(formatInfo) as ExportFormat[]).filter(f=>(f!=='dwg'||desktop?.exportDwg)&&(f!=='cdr'||desktop?.exportCdr)).map(f=><option key={f} value={f}>{formatInfo[f].label}</option>)}{!desktop?.exportCdr&&<option disabled>CDR — só no aplicativo instalado</option>}{!desktop?.exportDwg&&<option disabled>DWG — só no aplicativo instalado (use DXF)</option>}<option disabled>AI — não disponível (use PDF ou EPS)</option></select></label>
    {format==='cdr'&&<label className="settings-row">Versão do CDR<select value={cdrVersion} onChange={e=>setCdrVersion(Number(e.target.value))}>{cdrVersions.map(([v,l])=><option key={v} value={v}>{l} (versão {v})</option>)}</select></label>}
    <label className="settings-row">Área<select value={area} onChange={e=>setArea(e.target.value as ExportArea)}><option value="page">Página</option><option value="objects">Todos os objetos</option><option value="selection" disabled={!selectedIds.length}>Somente selecionados</option></select></label>
    {multi&&<label className="settings-row">Páginas<select value={pagesMode} onChange={e=>setPagesMode(e.target.value as 'current'|'all'|'range')}><option value="current">Página atual ({activePage(document)+1})</option><option value="all">Todas ({allPages.length})</option><option value="range">Escolher…</option></select>{pagesMode==='range'&&<input type="text" value={pagesText} aria-label="Páginas a exportar (ex.: 1-3, 5)" placeholder="ex.: 1-3, 5" onChange={e=>setPagesText(e.target.value)}/>}</label>}
    {multi&&pagesMode!=='current'&&<p className="muted">{chosenPages.length?`${chosenPages.length} página(s): ${chosenPages.join(', ')}. ${format==='pdf'?'Um PDF com todas.':'Um arquivo por página.'} A prévia mostra a página ${previewPage}.`:'Nenhuma página válida.'}</p>}
    {isRaster&&<fieldset className="export-group"><legend>Tamanho da imagem</legend>
     <label className="settings-row">Largura<span className="export-unit"><input type="number" min={1} value={pxW} aria-label="Largura em pixels" onChange={e=>setSize('w',Number(e.target.value))}/>px</span></label>
     <label className="settings-row">Altura<span className="export-unit"><input type="number" min={1} value={pxH} aria-label="Altura em pixels" onChange={e=>setSize('h',Number(e.target.value))}/>px</span></label>
     <label className="settings-row">Resolução<span className="export-unit"><input type="number" min={10} max={1200} value={dpi} aria-label="Resolução em pontos por polegada" onChange={e=>{const v=Number(e.target.value);if(v>=10&&v<=1200)setDpi(v);}}/>dpi</span></label>
     <div className="export-presets" role="group" aria-label="Resoluções comuns">{[72,150,300,600].map(v=><button type="button" key={v} className={dpi===v?'active':''} aria-pressed={dpi===v} onClick={()=>setDpi(v)} title={presetTips[v]}>{v} dpi</button>)}</div>
     <p className="muted">Largura e altura andam juntas (proporção travada).</p>
    </fieldset>}
    {isRaster&&<fieldset className="export-group"><legend>Cores e transparência</legend>
     <label className="settings-row">Modo de cor<select value={grayscale?'gray':'rgb'} onChange={e=>setGrayscale(e.target.value==='gray')}><option value="rgb">Cores RGB (24 bits)</option><option value="gray">Escala de cinza</option></select></label>
     {format!=='png'&&<label className="settings-row">Qualidade<input type="range" min="10" max="100" value={quality} aria-label="Qualidade da compressão" onChange={e=>setQuality(Number(e.target.value))}/><span>{quality}%</span></label>}
     {format!=='jpg'?<label className="settings-check"><input type="checkbox" checked={transparent} onChange={e=>setTransparent(e.target.checked)}/>Fundo transparente</label>:<p className="muted">JPG não tem transparência: o fundo sai branco.</p>}
    </fieldset>}
    {notes[format]&&<p>{notes[format]}</p>}
    {(()=>{try{const note=scene&&transparencyNote(scene,format);return note&&<p className="dialog-warning">{note}</p>;}catch{return null;}})()}
    {error&&<p role="alert" className="dialog-error">{error}</p>}
   </section>
  </div>
  <footer><button type="button" onClick={close}>Cancelar</button><button type="submit" className="primary" disabled={busy||!scene}>{busy?'Exportando…':'Exportar'}</button></footer>
 </form></dialog>;
}
const presetTips:Record<number,string>={72:'Tela e internet',150:'Impressão simples',300:'Impressão de qualidade',600:'Alta definição'};
const fileSize=(bytes:number)=>bytes<1024?`${bytes} bytes`:bytes<1024*1024?`${(bytes/1024).toLocaleString('pt-BR',{maximumFractionDigits:1})} KB`:`${(bytes/1024/1024).toLocaleString('pt-BR',{maximumFractionDigits:2})} MB`;
/** Prévia feita pelo mesmo código da exportação (bitmaps) ou pelo SVG (vetores), refeita um instante depois de cada mudança. */
function usePreview(scene:Scene|null,format:ExportFormat,dpi:number,transparent:boolean,quality:number,grayscale:boolean){
 const [state,setState]=useState<{url?:string;width:number;height:number;size?:number;estimate?:boolean;loading:boolean;error?:string}>({width:0,height:0,loading:true});
 useEffect(()=>{
  if(!scene){setState({width:0,height:0,loading:false});return;}
  let cancelled=false,url:string|undefined;setState(s=>({...s,loading:true,error:undefined}));
  const timer=window.setTimeout(async()=>{
   try{
    if(raster(format)){
     // Imagem muito grande: a prévia sai reduzida (o arquivo final mantém a resolução escolhida).
     const pixels=scene.area.width*scene.area.height*(dpi/96)**2,estimate=pixels>16_000_000,pdpi=estimate?dpi*Math.sqrt(16_000_000/pixels):dpi;
     const blob=await rasterize(scene,format as 'png'|'jpg'|'webp',pdpi,transparent,quality/100,grayscale);if(cancelled)return;
     url=URL.createObjectURL(blob);setState({url,width:Math.max(1,Math.round(scene.area.width*pdpi/96)),height:Math.max(1,Math.round(scene.area.height*pdpi/96)),size:estimate?undefined:blob.size,estimate,loading:false});
    }else{
     const svg=toSvg(scene,browserMeasure);if(cancelled)return;url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
     setState({url,width:scene.area.width,height:scene.area.height,size:format==='svg'?new Blob([svg]).size:undefined,loading:false});
    }
   }catch(e){if(!cancelled)setState({width:0,height:0,loading:false,error:e instanceof Error?e.message:'Não foi possível gerar a prévia.'});}
  },250);
  return()=>{cancelled=true;window.clearTimeout(timer);if(url)URL.revokeObjectURL(url);};
 },[scene,format,dpi,transparent,quality,grayscale]);
 return state;
}
