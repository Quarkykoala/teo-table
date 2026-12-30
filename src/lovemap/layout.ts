import type { Category } from './types.ts';

export const CATEGORIES: Category[] = ['Rituals', 'Obsessions', 'Values', 'Quirks'];
export const MAP_WIDTH = 340;
const ROW = 120;
/** Up to here every quote fits on screen at once. Beyond it, the map shows lights and wakes a few at a time. */
export const SKY_MAX = 12;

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

/** Snakes the nodes through three even columns, grouped by category, so one line can join them without crossing words. */
export function placeNodes<T extends MapItem>(nodes: readonly T[]): { placed: Placed<T>[]; height: number } {
  const ordered = [...nodes].sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
  const placed = ordered.map((node, i) => {
    const row = Math.floor(i / 3);
    const inRow = Math.min(3, ordered.length - row * 3);
    const step = row % 2 ? inRow - 1 - (i % 3) : i % 3;
    const x = inRow === 3 ? 58 + step * 112 : MAP_WIDTH / 2 + (step - (inRow - 1) / 2) * 130;
    return { node, x, y: 30 + row * ROW + (inRow === 3 && step === 1 ? 16 : 0) };
  });
  return { placed, height: Math.max(1, Math.ceil(ordered.length / 3)) * ROW + 26 };
}

/** A golden-angle spiral, oldest in the middle. Each new thing lands on the outside, so nothing jumps about. */
export function placeMemory<T extends MapItem>(nodes: readonly T[]): { placed: Placed<T>[]; height: number } {
  const reach = Math.max(175, nodes.length * 7.5);
  const placed = nodes.map((node, i) => {
    const angle = i * 2.39996 + 0.6;
    const out = Math.sqrt((i + 0.7) / nodes.length);
    return { node, x: MAP_WIDTH / 2 + 126 * out * Math.cos(angle), y: reach + 26 + reach * out * Math.sin(angle) };
  });
  return { placed, height: Math.round(reach * 2 + 92) };
}

/**
 * What belongs together: up to two earlier things from the same family ("night", "books"), otherwise the last
 * thing of the same kind, otherwise whatever was said just before. So nothing on a map is ever alone.
 */
export function linkNodes<Id>(nodes: ReadonlyArray<{ id: Id; category: Category; theme?: string | null }>): Array<[Id, Id]> {
  return nodes.flatMap((node, i) => {
    if (i === 0) return [];
    const earlier = nodes.slice(0, i).reverse();
    const family = earlier.filter((other) => node.theme && other.theme === node.theme).slice(0, 2);
    const kin = earlier.find((other) => other.category === node.category) ?? earlier[0];
    return (family.length ? family : [kin]).map((other): [Id, Id] => [other.id, node.id]);
  });
}

/** A quote as it stands on the map: no marks around it, a capital to start, and lines of even length. */
const LABEL_MAX = 60;
/** A long sentence is shortened on the map only. Tapping it shows all of it. */
const shorten = (text: string): string =>
  text.length <= LABEL_MAX ? text : `${text.slice(0, text.lastIndexOf(' ', LABEL_MAX - 1)).replace(/[,;:]$/, '')}…`;

export function mapLabel(quote: string): string[] {
  const text = shorten(quote.charAt(0).toUpperCase() + quote.slice(1));
  const lines = wrapLabel(text);
  for (let max = 6; max < 15; max += 1) {
    const even = wrapLabel(text, max);
    if (even.length === lines.length) return even;
  }
  return lines;
}

/** Wraps a quote and puts it in quotation marks. */
export const wrapQuote = (quote: string, max?: number): string[] => wrapLabel(`“${shorten(quote).replace(/“/g, '‘').replace(/”/g, '’')}”`, max);

function wrapLabel(label: string, max = 15): string[] {
  const lines: string[] = [];
  for (const word of label.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && last.length + word.length < max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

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
