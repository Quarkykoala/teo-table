/** The questions an Identity Map is made from. Shared by the form and the server. */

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

/** How a saved map grows: one question at a time, a few things from each answer. */
export const GROW_NODES = 4;
export const MAX_MAP_NODES = 60;
/** A little under a day, so "same time tomorrow" always works. */
export const GROW_EVERY_MS = 20 * 60 * 60_000;

export const MAP_QUESTIONS: readonly MapQuestion[] = [
  { id: 'hill', text: 'What is a weird hill you’ll happily die on?', category: 'Values' },
  { id: 'sunday', text: 'Describe your ideal Sunday with zero obligations.', category: 'Rituals' },
  { id: 'obsession', text: 'What is something you’re quietly obsessed with right now?', category: 'Obsessions' },
  { id: 'tease', text: 'What do your friends tease you about?', category: 'Quirks' },
  { id: 'explain', text: 'What could you explain for an hour without notes?', category: 'Obsessions' },
];

/** Asked one a day once the map exists. The ones a member has not answered come first. */
export const GROW_QUESTIONS: readonly MapQuestion[] = [
  ...MAP_QUESTIONS.slice(CORE_QUESTIONS),
  { id: 'kept', text: 'What have you kept for far too long?', category: 'Quirks' },
  { id: 'awake', text: 'Where does your mind go when you can’t sleep?', category: 'Obsessions' },
  { id: 'ten', text: 'What did you love at ten that you still love now?', category: 'Obsessions' },
  { id: 'place', text: 'Which place do you keep going back to?', category: 'Rituals' },
  { id: 'again', text: 'What do you watch, read or listen to again and again?', category: 'Obsessions' },
  { id: 'same', text: 'What small thing do you do the same way every time?', category: 'Rituals' },
  { id: 'changed', text: 'What have you changed your mind about?', category: 'Values' },
  { id: 'proud', text: 'What are you oddly proud of?', category: 'Quirks' },
  { id: 'bad-day', text: 'What puts a bad day right?', category: 'Rituals' },
  { id: 'trust', text: 'What makes you trust someone quickly?', category: 'Values' },
  { id: 'better', text: 'What do you want to get good at, just for yourself?', category: 'Obsessions' },
  { id: 'evening', text: 'What does a perfect evening at home look like?', category: 'Rituals' },
];
