import { applyBlur, type BlurKind, type BlurParams } from './blurFilters';
import type { Pixels } from './bitmapEffects';
// Desfoque no tamanho real em segundo plano: a janela continua respondendo em imagens grandes.
self.onmessage = (event: MessageEvent<{ pixels: Pixels; kind: BlurKind; params: BlurParams }>) => {
  try {
    const { pixels, kind, params } = event.data, out = applyBlur(pixels, kind, params);
    (self as unknown as Worker).postMessage({ ok: true, pixels: out }, [out.data.buffer]);
  } catch (error) { self.postMessage({ ok: false, error: error instanceof Error ? error.message : 'Falha no desfoque.' }); }
};
