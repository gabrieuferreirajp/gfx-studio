import type { Pixels } from './bitmapEffects';
import type { NoiseKind, NoiseParams } from './noiseFilters';

/** Roda o filtro de ruído no Web Worker (fora da tela principal). Sem limite de tempo: imagens enormes podem levar alguns segundos. */
export function runNoise(pixels: Pixels, kind: NoiseKind, params: NoiseParams): Promise<Pixels> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./noise.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = event => { worker.terminate(); if (event.data.ok) resolve(event.data.pixels); else reject(new Error(event.data.error)); };
    worker.onerror = event => { worker.terminate(); reject(new Error(`Falha no filtro de ruído: ${event.message || 'não foi possível carregar o cálculo'}.`)); };
    worker.postMessage({ pixels, kind, params }, [pixels.data.buffer]);
  });
}
