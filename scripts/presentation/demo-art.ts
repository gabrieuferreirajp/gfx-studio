// Desenho de exemplo da apresentação: objetos de verdade do GFX Studio (formas, degradês e texto), gravados como
// conteúdo da área de transferência do programa. Uso: node scripts/presentation/demo-art.ts <saída.txt>
import { writeFileSync } from 'node:fs';
import { createObject, type VectorObject } from '../../src/document/model.ts';
import { gradientFill } from '../../src/document/paint.ts';
import { dragGradient, gradientPresets, presetRecipe, type GradientStyle } from '../../src/document/gradientStops.ts';
import { polygonObject, starObject, defaultShapeOptions } from '../../src/geometry/shapeFactory.ts';
import { createText, defaultTextStyle, approximateMeasure } from '../../src/text/textLayout.ts';
import { serializeClip } from '../../src/io/clipboard.ts';

const preset = (name: string) => presetRecipe(gradientPresets.find(p => p.name === name)!, '#000000', '#ffffff');
const paint = (o: VectorObject, name: string, style: GradientStyle, start: { x: number; y: number }, end: { x: number; y: number }, opacity = 1) =>
  gradientFill(o, dragGradient(preset(name), style, false, opacity, start, end));
const box = (type: 'rectangle' | 'ellipse', x: number, y: number, width: number, height: number) => ({ ...createObject(type, x, y, '#000000'), width, height, stroke: 'none', strokeWidth: 0 });

const objects: VectorObject[] = [
  paint(box('rectangle', 70, 90, 654, 620), 'Oceano', 'linear', { x: 0.5, y: 1 }, { x: 0.5, y: 0 }),
  paint(box('ellipse', 230, 170, 330, 330), 'Pôr do sol', 'radial', { x: 0.62, y: 0.3 }, { x: 0.05, y: 1 }),
  paint({ ...starObject({ x: 500, y: 130, width: 170, height: 170 }, { ...defaultShapeOptions, points: 5, sharpness: 55 }, { fill: '#000000', stroke: 'none' }), strokeWidth: 0 }, 'Dourado', 'linear', { x: 0, y: 0 }, { x: 1, y: 1 }),
  paint(box('ellipse', 110, 470, 300, 150), 'Floresta', 'reflected', { x: 0.5, y: 0.5 }, { x: 0.5, y: 0 }, 0.9),
  { ...paint({ ...polygonObject({ x: 470, y: 430, width: 200, height: 200 }, { ...defaultShapeOptions, sides: 6 }, { fill: '#000000', stroke: '#ffffff' }) }, 'Fogo', 'linear', { x: 0, y: 1 }, { x: 1, y: 0 }), stroke: '#ffffff', strokeWidth: 6 },
  { ...createText(90, 790, '#141416', { ...defaultTextStyle, fontFamily: 'Segoe UI', fontSize: 72, bold: true }, approximateMeasure), text: 'GFX Studio' } as VectorObject,
];
writeFileSync(process.argv[2], serializeClip(objects));
console.log(`${objects.length} objetos de exemplo gravados.`);
