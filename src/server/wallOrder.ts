/**
 * Which open wall questions a member would most enjoy answering, judged from their Identity Map (spec 010).
 * Only an order: every question stays on the wall for everyone, and without a model it is the wall's own order.
 */

import type { DatabaseSync } from 'node:sqlite';
import { BACKGROUND_MS, type Decide } from './decide.ts';
import { isReading, knownThings } from './loveMap.ts';
import { HIDDEN_REPORT_THRESHOLD } from './wall.ts';

/** The most recently active questions that are looked at, and how many are suggested. */
const LOOK_AT = 40;
export const SUGGESTED = 5;

const LEVELS = [
  'Nothing on the map touches this question',
  'They could answer it, like anyone could',
  'It is close to something they care about',
  'It asks about something they clearly love, do or believe, so they would have a story ready',
];

export interface OpenQuestion {
  id: number;
  text: string;
}

/** The questions in the order this person would enjoy them. Equal ones keep the order they came in. */
export async function orderQuestions(decide: Decide, quotes: readonly string[], questions: readonly OpenQuestion[]): Promise<number[]> {
  const reply = await decide(
    `What one person has said about who they are:\n${quotes.map((quote) => `- "${quote}"`).join('\n')}`,
    Object.fromEntries(
      questions.map(({ text }, i) => [
        `q${i}`,
        { type: 'score', instructions: `How much would this person have to say about this question: "${text}"`, criteria: LEVELS },
      ]),
    ),
    BACKGROUND_MS,
  );
  return questions
    .map(({ id }, i) => ({ id, score: reply[`q${i}`]?.score ?? 0 }))
    .sort((a, b) => b.score - a.score)
    .map(({ id }) => id);
}

/** Questions by others that this member can still answer, in the wall's own order. */
export function openQuestions(db: DatabaseSync, userId: string): OpenQuestion[] {
  return db
    .prepare(
      `SELECT p.id, p.text FROM prompts p
        WHERE p.user_id <> ? AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.prompt_id = p.id AND a.user_id = ?)
          AND (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'prompt' AND r.item_id = p.id) < ?
        ORDER BY p.last_activity_at DESC, p.id DESC LIMIT ?`,
    )
    .all(userId, userId, HIDDEN_REPORT_THRESHOLD, LOOK_AT) as unknown as OpenQuestion[];
}

const KEPT = 500;

/** Remembers each member's order until their map or the open questions change, so coming back costs nothing. */
export function createWallOrder(db: DatabaseSync, decide: Decide): { learn: (userId: string) => Promise<void>; suggest: (userId: string) => number[] } {
  const orders = new Map<string, { basis: string; ids: number[] }>();
  const basisOf = (userId: string, questions: readonly OpenQuestion[]): string =>
    `${knownThings(db, userId).map(({ id }) => id).join()} ${questions.map(({ id }) => id).sort((a, b) => a - b).join()}`;
  return {
    async learn(userId) {
      const questions = openQuestions(db, userId);
      const quotes = knownThings(db, userId).map(({ quote }) => quote);
      if (!isReading(db, userId) || quotes.length === 0 || questions.length < 2) return;
      const basis = basisOf(userId, questions);
      if (orders.get(userId)?.basis === basis) return;
      const ids = await orderQuestions(decide, quotes, questions);
      orders.delete(userId);
      orders.set(userId, { basis, ids });
      const [oldest] = orders.keys();
      if (orders.size > KEPT) orders.delete(oldest);
    },
    suggest(userId) {
      const questions = openQuestions(db, userId);
      const order = orders.get(userId);
      // An older order is not used: turning reading off, or changing the map, must count at once.
      const known = order && isReading(db, userId) && order.basis === basisOf(userId, questions);
      return (known ? order.ids : questions.map(({ id }) => id)).slice(0, SUGGESTED);
    },
  };
}
