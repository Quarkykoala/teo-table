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

/** Daily questions, including cards from TwoTable's original Spark & Curiosity and Story & Depth decks. */
export const GROW_QUESTIONS: readonly MapQuestion[] = [
  { id: 'ease', text: 'What kind of humor or shared moment usually helps you relax around someone new?', category: 'Quirks' },
  ...MAP_QUESTIONS.slice(CORE_QUESTIONS),
  { id: 'gesture', text: 'In close friendships or past relationships, what small gesture makes you feel genuinely cared for without anyone having to announce it?', category: 'Values' },
  { id: 'kept', text: 'What have you kept for far too long?', category: 'Quirks' },
  { id: 'detour', text: 'What’s the most unexpectedly good detour, wrong turn, or changed plan you’ve ever had?', category: 'Quirks' },
  { id: 'awake', text: 'Where does your mind go when you can’t sleep?', category: 'Obsessions' },
  { id: 'silence', text: 'Think of your favorite friend to just sit in silence with—what makes being around them feel effortless?', category: 'Values' },
  { id: 'ten', text: 'What did you love at ten that you still love now?', category: 'Obsessions' },
  { id: 'party', text: 'When you’re at a crowded party where you only know two people, where do you usually end up by hour two?', category: 'Quirks' },
  { id: 'place', text: 'Which place do you keep going back to?', category: 'Rituals' },
  { id: 'respect', text: 'What makes you feel truly respected by someone—especially when you both disagree?', category: 'Values' },
  { id: 'again', text: 'What do you watch, read or listen to again and again?', category: 'Obsessions' },
  { id: 'hour', text: 'If you could freeze one time of day—golden hour, crisp early morning, or midnight quiet—which one belongs to you?', category: 'Rituals' },
  { id: 'same', text: 'What small thing do you do the same way every time?', category: 'Rituals' },
  { id: 'effort', text: 'What’s something people often assume is easy for you, that actually takes quiet effort behind the scenes?', category: 'Quirks' },
  { id: 'changed', text: 'What have you changed your mind about?', category: 'Values' },
  { id: 'home-habit', text: 'What’s one unspoken habit from the home you grew up in that you’d love to keep—and one you’d rather do differently?', category: 'Rituals' },
  { id: 'proud', text: 'What are you oddly proud of?', category: 'Quirks' },
  { id: 'risk', text: 'What’s a risk you took that didn’t go according to plan, yet you’re still genuinely glad you tried?', category: 'Values' },
  { id: 'bad-day', text: 'What puts a bad day right?', category: 'Rituals' },
  { id: 'landscape', text: 'Which city, neighborhood, or landscape made you feel most like yourself within ten minutes of arriving?', category: 'Quirks' },
  { id: 'trust', text: 'What makes you trust someone quickly?', category: 'Values' },
  { id: 'conversations', text: 'What kind of conversations make you lose track of time—and what kind quietly drain your battery?', category: 'Obsessions' },
  { id: 'better', text: 'What do you want to get good at, just for yourself?', category: 'Obsessions' },
  { id: 'green-flag', text: 'What’s a subtle green flag you notice right away in how someone treats waiters, drivers, or strangers?', category: 'Values' },
  { id: 'evening', text: 'What does a perfect evening at home look like?', category: 'Rituals' },
  { id: 'celebrations', text: 'How do big, noisy extended-family or group celebrations usually leave you feeling?', category: 'Quirks' },
  { id: 'busy', text: 'When life gets unusually busy, what’s the first good habit you drop—and how do you find your way back to it?', category: 'Rituals' },
  { id: 'help', text: 'Are you quicker to ask for help when you’re struggling, or to carry things quietly until you’ve already solved half of it?', category: 'Values' },
];
