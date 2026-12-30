import type { Category } from './types.ts';

export const CATEGORIES: Category[] = ['Rituals', 'Obsessions', 'Values', 'Quirks'];
export const MAP_WIDTH = 340;
const ROW = 122;

export interface MapItem {
  id: string;
  quote: string;
  category: Category;
}

export interface Placed<T extends MapItem> {
  node: T;
  x: number;
  y: number;
}

const hash = (text: string): number => {
  let value = 2166136261;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return value >>> 0;
};

/** Snakes the nodes through three columns, grouped by category, with a small stable wobble. */
export function placeNodes<T extends MapItem>(nodes: readonly T[]): { placed: Placed<T>[]; height: number } {
  const ordered = [...nodes].sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
  const placed = ordered.map((node, i) => {
    const row = Math.floor(i / 3);
    const inRow = Math.min(3, ordered.length - row * 3);
    const step = row % 2 ? inRow - 1 - (i % 3) : i % 3;
    const x = inRow === 3 ? 58 + step * 112 : MAP_WIDTH / 2 + (step - (inRow - 1) / 2) * 130;
    const seed = hash(node.quote);
    return { node, x: x + (seed % 11) - 5, y: 34 + row * ROW + (step === 1 ? 22 : 0) + ((seed >> 5) % 13) - 6 };
  });
  return { placed, height: Math.max(1, Math.ceil(ordered.length / 3)) * ROW + 26 };
}

/** Wraps a quote and puts it in quotation marks. */
export const wrapQuote = (quote: string, max?: number): string[] => wrapLabel(`“${quote.replace(/“/g, '‘').replace(/”/g, '’')}”`, max);

function wrapLabel(label: string, max = 15): string[] {
  const lines: string[] = [];
  for (const word of label.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && last.length + word.length < max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** Paper behind the middle of a label, so vertical connecting lines never run through the words. */
export const labelPlate = (lines: readonly string[], radius: number) => ({ x: -16, y: radius + 5, width: 32, height: lines.length * 15 + 7 });

/** Each category has its own mark, so the map never relies on colour alone. SVG path centred on 0,0. */
export function markPath(category: Category, r: number): string {
  const circle = (q: number) => `M${-q} 0a${q} ${q} 0 1 0 ${2 * q} 0a${q} ${q} 0 1 0 ${-2 * q} 0Z`;
  switch (category) {
    case 'Rituals':
      return circle(r * 0.8);
    case 'Obsessions': {
      const s = r * 1.35;
      const t = r * 0.32;
      return `M0 ${-s}L${t} ${-t}L${s} 0L${t} ${t}L0 ${s}L${-t} ${t}L${-s} 0L${-t} ${-t}Z`;
    }
    case 'Values':
      return `${circle(r)}${circle(r * 0.55)}`;
    case 'Quirks':
      return `M0 ${-r * 1.1}L${r} ${r * 0.75}L${-r} ${r * 0.75}Z`;
  }
}
