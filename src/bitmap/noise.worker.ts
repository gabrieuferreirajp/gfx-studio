import { applyNoise, type NoiseKind, type NoiseParams } from './noiseFilters';
import type { Pixels } from './bitmapEffects';
// Ruído no tamanho real em segundo plano: a janela continua respondendo em imagens grandes.
self.onmessage = (event: MessageEvent<{ pixels: Pixels; kind: NoiseKind; params: NoiseParams }>) => {
  try {
    const { pixels, kind, params } = event.data, out = applyNoise(pixels, kind, params);
    (self as unknown as Worker).postMessage({ ok: true, pixels: out }, [out.data.buffer]);
  } catch (error) { self.postMessage({ ok: false, error: error instanceof Error ? error.message : 'Falha no filtro de ruído.' }); }
};
