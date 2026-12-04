import {test} from 'node:test';
import assert from 'node:assert/strict';
import paper from 'paper';
import {shapeRegions,buildShapes} from '../src/geometry/shapeBuilder.ts';
import {worldCommands} from '../src/geometry/worldGeometry.ts';
import {createObject,type VectorObject} from '../src/document/model.ts';
import {commandsToSvg,createPathObject} from '../src/geometry/pathGeometry.ts';
const rect=(x:number,y:number,w:number,h:number,fill='#7774e7')=>({...createObject('rectangle',x,y,fill),width:w,height:h});
const ellipse=(x:number,y:number,w:number,h:number)=>({...createObject('ellipse',x,y,'#e74c3c'),width:w,height:h});
const ids=(objects:VectorObject[])=>objects.map(o=>o.id);
function geometry(o:VectorObject){
  const s=new paper.PaperScope();s.setup(new s.Size(1,1));
  const p=new s.CompoundPath({pathData:commandsToSvg(worldCommands(o)),insert:false});p.fillRule=o.fillRule??'nonzero';
  const r={area:Math.abs(p.area),contains:(x:number,y:number)=>p.contains(new s.Point(x,y))};s.project.remove();return r;
}
const near=(a:number,b:number,tolerance=1e-3)=>assert.ok(Math.abs(a-b)<=tolerance*Math.max(1,Math.abs(b)),`${a} ≠ ${b}`);
const regionAt=(regions:ReturnType<typeof shapeRegions>['regions'],x:number,y:number)=>regions.findIndex(r=>{
  const s=new paper.PaperScope();s.setup(new s.Size(1,1));const p=new s.CompoundPath({pathData:commandsToSvg(r.commands),insert:false});const inside=p.contains(new s.Point(x,y));s.project.remove();return inside;
});

test('dois retângulos sobrepostos viram três partes com donos e áreas certas',()=>{
  const a=rect(0,0,100,100),b=rect(50,0,100,100),{regions}=shapeRegions([a,b],ids([a,b]));
  assert.equal(regions.length,3);
  const areas=regions.map(r=>Math.round(r.area)).sort((x,y)=>x-y);assert.deepEqual(areas,[5000,5000,5000]);
  const middle=regions[regionAt(regions,75,50)];assert.deepEqual(middle.owners,[a.id,b.id]);
  assert.deepEqual(regions[regionAt(regions,10,50)].owners,[a.id]);
  near(middle.box.x,50);near(middle.box.width,50);
});
test('três círculos (Venn) dão sete partes e um anel cercado gera o vão',()=>{
  const c=[ellipse(0,0,100,100),ellipse(60,0,100,100),ellipse(30,50,100,100)];
  assert.equal(shapeRegions(c,ids(c)).regions.length,7);
  // Quatro barras formando uma moldura: oito partes (4 cantos + 4 lados) e o vão do meio.
  const f=[rect(0,0,100,20),rect(0,80,100,20),rect(0,0,20,100),rect(80,0,20,100)],{regions}=shapeRegions(f,ids(f));
  assert.equal(regions.length,9);
  const gap=regions[regionAt(regions,50,50)];assert.deepEqual(gap.owners,[]);near(gap.area,3600);
});
test('linha aberta e linha-guia dividem as partes',()=>{
  const a=rect(0,0,100,100),line=createPathObject([{x:50,y:-20},{x:50,y:120}],false,'#000000');
  assert.equal(shapeRegions([a,line],ids([a,line])).regions.length,2);
  // Linha que termina dentro da forma não divide (ponta solta).
  const short=createPathObject([{x:50,y:-20},{x:50,y:50}],false,'#000000');
  assert.throws(()=>shapeRegions([a],ids([a])),/pelo menos duas/);
  assert.equal(shapeRegions([a,short],ids([a,short])).regions.length,1);
  const b=rect(50,0,100,100),{regions}=shapeRegions([a,b],ids([a,b]),{guides:[{id:'g',axis:'y',position:40}]});
  assert.equal(regions.length,6);
});
test('arrastar solda as partes num objeto novo e tira as partes das origens',()=>{
  const a=rect(0,0,100,100,'#ff0000'),b=rect(50,0,100,100,'#00ff00'),objects=[a,b],{regions}=shapeRegions(objects,ids(objects));
  const left=regionAt(regions,10,50),mid=regionAt(regions,75,50);
  const result=buildShapes(objects,ids(objects),[mid,left],'add');
  // O objeto novo usa o estilo da forma da frente da primeira parte (b, verde) e fica logo acima dela.
  assert.equal(result.objects.length,2);
  const created=result.objects.find(o=>o.id===result.resultId)!;
  assert.equal(created.fill,'#00ff00');assert.equal(result.objects.at(-1)!.id,created.id);
  near(geometry(created).area,10000);assert.ok(geometry(created).contains(10,50)&&geometry(created).contains(75,50));
  // `a` ficou vazio e foi apagado; `b` perdeu a parte do meio.
  assert.ok(!result.objects.some(o=>o.id===a.id));
  const restB=result.objects[0];near(geometry(restB).area,5000);assert.ok(!geometry(restB).contains(75,50)&&geometry(restB).contains(125,50));
});
test('Alt+arrastar (excluir) remove as partes; clique transforma uma parte em objeto',()=>{
  const a=rect(0,0,100,100),b=rect(50,0,100,100),objects=[a,b],{regions}=shapeRegions(objects,ids(objects)),mid=regionAt(regions,75,50);
  const removed=buildShapes(objects,ids(objects),[mid],'delete');
  assert.equal(removed.objects.length,2);assert.equal(removed.resultId,null);
  for(const o of removed.objects){near(geometry(o).area,5000);assert.ok(!geometry(o).contains(75,50));}
  const own=buildShapes(objects,ids(objects),[mid],'add');
  assert.equal(own.objects.length,3);near(geometry(own.objects.find(o=>o.id===own.resultId)!).area,5000);
  // Vão: excluir não tem o que remover; adicionar preenche o vão.
  const f=[rect(0,0,100,20),rect(0,80,100,20),rect(0,0,20,100),rect(80,0,20,100)],fr=shapeRegions(f,ids(f)).regions,gap=regionAt(fr,50,50);
  assert.throws(()=>buildShapes(f,ids(f),[gap],'delete'),/vãos/);
  const filled=buildShapes(f,ids(f),[gap],'add');assert.equal(filled.objects.length,5);near(geometry(filled.objects.find(o=>o.id===filled.resultId)!).area,3600);
});
test('cache por chave reaproveita as partes e 20 formas calculam rápido',()=>{
  const shapes=Array.from({length:20},(_,i)=>ellipse((i%5)*60,Math.floor(i/5)*60,100,100)),list=ids(shapes);
  const first=shapeRegions(shapes,list,{key:'k1'});
  assert.ok(first.regions.length>40,`${first.regions.length} partes`);
  assert.ok(first.ms<1500,`${first.ms} ms`);
  const again=shapeRegions(shapes,list,{key:'k1'});assert.equal(again.regions.length,first.regions.length);
  const total=first.regions.reduce((s,r)=>s+r.area,0);
  const union=buildShapes(shapes,list,first.regions.map((_,i)=>i),'add',{key:'k1'});
  // Todas as partes soldadas: sobra só o objeto novo, com a área da soma das partes (sem frestas).
  assert.equal(union.objects.length,1);near(geometry(union.objects[0]).area,total,1e-3);
});
