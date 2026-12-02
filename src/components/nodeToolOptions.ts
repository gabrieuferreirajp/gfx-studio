import { useSyncExternalStore } from 'react';

/**
 * Opções da ferramenta Forma que valem para a barra e para o canvas: Esticar/escalar ou Girar/inclinar nós
 * (8 alças em volta dos nós marcados), Modo elástico e o valor do Bojo (−100 a 100 %, 50 de início).
 */
export type NodeTransformMode = 'none' | 'scale' | 'rotate';
export interface NodeToolOptions { transform: NodeTransformMode; elastic: boolean; bulge: number }
let options: NodeToolOptions = { transform: 'none', elastic: false, bulge: 50 };
const listeners = new Set<() => void>();
export const nodeToolOptions = {
  get: () => options,
  set: (patch: Partial<NodeToolOptions>) => { options = { ...options, ...patch }; listeners.forEach(l => l()); },
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};
export const useNodeToolOptions = () => useSyncExternalStore(nodeToolOptions.subscribe, nodeToolOptions.get);
