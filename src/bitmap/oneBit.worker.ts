import { convertOneBit, type OneBitParams } from './oneBit';
import type { Pixels } from './bitmapEffects';
// Preto e branco (1 bit) no tamanho real em segundo plano: a janela continua respondendo em imagens grandes.
self.onmessage = (event: MessageEvent<{ pixels: Pixels; params: OneBitParams }>) => {
  try {
    const out = convertOneBit(event.data.pixels, event.data.params);
    (self as unknown as Worker).postMessage({ ok: true, pixels: out }, [out.data.buffer]);
  } catch (error) { self.postMessage({ ok: false, error: error instanceof Error ? error.message : 'Falha na conversão para 1 bit.' }); }
};
