import type { Pixels } from './bitmapEffects';
import type { OneBitParams } from './oneBit';

/** Converte em 1 bit no Web Worker (fora da tela principal). */
export function runOneBit(pixels: Pixels, params: OneBitParams): Promise<Pixels> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./oneBit.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = event => { worker.terminate(); if (event.data.ok) resolve(event.data.pixels); else reject(new Error(event.data.error)); };
    worker.onerror = event => { worker.terminate(); reject(new Error(`Falha na conversão para 1 bit: ${event.message || 'não foi possível carregar o cálculo'}.`)); };
    worker.postMessage({ pixels, params }, [pixels.data.buffer]);
  });
}
