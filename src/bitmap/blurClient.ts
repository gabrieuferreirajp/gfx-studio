import type { Pixels } from './bitmapEffects';
import type { BlurKind, BlurParams } from './blurFilters';

/** Roda o desfoque no Web Worker (fora da tela principal). Sem limite de tempo: imagens enormes podem levar alguns segundos. */
export function runBlur(pixels: Pixels, kind: BlurKind, params: BlurParams): Promise<Pixels> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./blur.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = event => { worker.terminate(); if (event.data.ok) resolve(event.data.pixels); else reject(new Error(event.data.error)); };
    worker.onerror = event => { worker.terminate(); reject(new Error(`Falha no desfoque: ${event.message || 'não foi possível carregar o cálculo'}.`)); };
    worker.postMessage({ pixels, kind, params }, [pixels.data.buffer]);
  });
}
