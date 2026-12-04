/** Formatos de arquivo que o GFX Studio abre além do próprio projeto (a lista vive aqui para os testes e o editor usarem a mesma). */
export type ExternalKind = 'svg' | 'cdr' | 'pdf' | 'ai' | 'eps' | 'dxf' | 'dwg' | 'plt' | 'emf' | 'wmf' | 'psd' | 'cmx' | 'ps' | 'prn' | 'docx' | 'rtf' | 'txt';
/** Formatos que só o conversor do TraceDraw lê (sem o caminho antigo do Inkscape). */
export const TDRAW_ONLY: ExternalKind[] = ['plt', 'emf', 'wmf', 'psd', 'cmx', 'ps', 'prn', 'docx', 'rtf', 'txt'];
export const externalKind = (fileName: string): ExternalKind | null => { const ext = fileName.toLowerCase().match(/\.(svg|cdr|pdf|ai|eps|dxf|dwg|plt|emf|wmf|psd|cmx|ps|prn|docx|rtf|txt)$/)?.[1]; return (ext as ExternalKind) ?? null; };
