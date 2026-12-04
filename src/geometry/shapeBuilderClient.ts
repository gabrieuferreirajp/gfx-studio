import type { VectorObject } from '../document/model.ts';
import type { BooleanResult } from './booleanGeometry.ts';
import type { ShapeBuildMode, ShapeBuilderOptions, ShapeRegionsResult } from './shapeBuilder.ts';

/**
 * Construtor de formas: um worker do motor vetorial que fica aberto enquanto a ferramenta está ativa. Assim o Paper.js
 * carrega uma vez só e as partes calculadas ficam guardadas lá (pela chave) para soldar ou remover sem recalcular.
 */
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number };
let worker: Worker | null = null, ready: Promise<void> | null = null, seq = 0;
const pending = new Map<number, Pending>();
function fail(message: string) { for (const p of pending.values()) { window.clearTimeout(p.timer); p.reject(new Error(message)); } pending.clear(); worker?.terminate(); worker = null; ready = null; }
function start(): Promise<void> {
  if (ready) return ready;
  const w = new Worker(new URL('./boolean.worker.ts', import.meta.url), { type: 'module' }); worker = w;
  ready = new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { reject(new Error('O motor vetorial não carregou. Tente novamente.')); fail('O motor vetorial não carregou.'); }, 30000);
    w.onmessage = event => {
      if (event.data?.ready) { window.clearTimeout(timer); resolve(); return; }
      const p = pending.get(event.data?.id); if (!p) return;
      pending.delete(event.data.id); window.clearTimeout(p.timer);
      if (event.data.ok) p.resolve(event.data.result); else p.reject(new Error(event.data.error));
    };
    w.onerror = event => { window.clearTimeout(timer); reject(new Error('Falha no motor vetorial.')); fail(`Falha no motor vetorial: ${event.message || 'não foi possível calcular'}. O documento foi preservado.`); };
  });
  return ready;
}
async function request<T>(objects: VectorObject[], ids: string[], operation: 'shapeRegions' | 'shapeBuild', params: unknown): Promise<T> {
  await start();
  const id = ++seq, w = worker!;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => { pending.delete(id); reject(new Error('Tempo de cálculo excedido. Selecione menos formas e tente novamente.')); fail('Cálculo interrompido.'); }, 15000);
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
    try { w.postMessage({ objects, ids, operation, params, id }); } catch (error) { pending.delete(id); window.clearTimeout(timer); reject(error instanceof Error ? error : new Error('Falha ao enviar ao motor vetorial.')); }
  });
}
export const requestShapeRegions = (objects: VectorObject[], ids: string[], options: ShapeBuilderOptions) => request<ShapeRegionsResult>(objects, ids, 'shapeRegions', options);
export const requestShapeBuild = (objects: VectorObject[], ids: string[], picked: number[], mode: ShapeBuildMode, options: ShapeBuilderOptions) => request<BooleanResult>(objects, ids, 'shapeBuild', { ...options, picked, mode });
/** Fecha o worker (ao sair da ferramenta), liberando a memória das partes guardadas. */
export function closeShapeBuilder() { if (worker) fail('Construtor de formas encerrado.'); }
