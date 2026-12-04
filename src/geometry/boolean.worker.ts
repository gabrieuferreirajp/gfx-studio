import { performBoolean, type BooleanOperation } from './booleanGeometry';
import { performOutline } from './outlineGeometry';
import { performContour, performSweep } from './effectsGeometry';
import type { ContourParams, SweepParams } from './effects';
import type { VectorObject } from '../document/model';
import { performCut, type CutOperation, type CutParams } from './cutGeometry';
import { buildShapes, shapeRegions, type ShapeBuildMode, type ShapeBuilderOptions } from './shapeBuilder';
export type WorkerOperation = BooleanOperation | 'outline' | 'contour' | 'sweep' | 'cut' | 'shapeRegions' | 'shapeBuild';
self.onmessage=(event:MessageEvent<{objects:VectorObject[];ids:string[];operation:WorkerOperation;params?:unknown;id?:number}>)=>{
  try {
    const {objects,ids,operation,params,id}=event.data;
    // Construtor de formas: o worker fica aberto e guarda as partes calculadas (ver shapeBuilderClient).
    if(operation==='shapeRegions'){self.postMessage({ok:true,result:shapeRegions(objects,ids,params as ShapeBuilderOptions),id});return;}
    if(operation==='shapeBuild'){const p=params as ShapeBuilderOptions&{picked:number[];mode:ShapeBuildMode};self.postMessage({ok:true,result:buildShapes(objects,ids,p.picked,p.mode,p),id});return;}
    const result=operation==='cut'?performCut(objects,ids,(params as {operation:CutOperation}).operation,(params as {params:CutParams}).params):operation==='outline'?performOutline(objects,ids):operation==='contour'?performContour(objects,ids,params as ContourParams):operation==='sweep'?performSweep(objects,ids,params as SweepParams):performBoolean(objects,ids,operation);
    self.postMessage({ok:true,result});
  }
  catch(error){self.postMessage({ok:false,error:error instanceof Error?error.message:'Falha na operação vetorial.',id:event.data.id});}
};
self.postMessage({ready:true});
