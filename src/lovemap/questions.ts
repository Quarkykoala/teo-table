/** The questions a Love Map is made from. Shared by the form and the server. */

import type { Category } from './types.ts';

export interface MapQuestion {
  id: string;
  text: string;
  category: Category;
}

/** The first three are always asked; the rest only when the map is still short. */
export const CORE_QUESTIONS = 3;
export const MIN_MAP_NODES = 3;
export const MAP_ANSWER_MAX_LENGTH = 1000;

export const MAP_QUESTIONS: readonly MapQuestion[] = [
  { id: 'hill', text: 'What is a weird hill you’ll happily die on?', category: 'Values' },
  { id: 'sunday', text: 'Describe your ideal Sunday with zero obligations.', category: 'Rituals' },
  { id: 'obsession', text: 'What is something you’re quietly obsessed with right now?', category: 'Obsessions' },
  { id: 'tease', text: 'What do your friends tease you about?', category: 'Quirks' },
  { id: 'explain', text: 'What could you explain for an hour without notes?', category: 'Obsessions' },
];
