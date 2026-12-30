/**
 * Which open wall questions a member would most enjoy answering, judged from their Identity Map (spec 010).
 * A suggestion only: every question stays on the wall for everyone, in the wall's own order.
 */

import type { DatabaseSync } from 'node:sqlite';
import { BACKGROUND_MS, type Decide } from './decide.ts';
import { isReading, knownThings, READERS } from './loveMap.ts';
import { SEED_AUTHOR_ID } from './seed.ts';
import { HIDDEN_REPORT_THRESHOLD } from './wall.ts';

/** The most recently active questions that are looked at, and how many are suggested. */
const LOOK_AT = 40;
export const SUGGESTED = 3;

const LEVELS = [
  'Nothing on the map touches this question',
  'They could answer it, like anyone could',
  'It is close to something they care about',
  'It asks about something they clearly love, do or believe, so they would have a story ready',
];
const WORTH_SUGGESTING = 1.5;

export interface OpenQuestion {
  id: number;
  text: string;
}

/** The questions in the order this person would enjoy them. Equal ones keep the order they came in. */
export async function orderQuestions(
  decide: Decide,
  quotes: readonly string[],
  questions: readonly OpenQuestion[],
): Promise<Array<{ id: number; score: number }>> {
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
  return questions.map(({ id }, i) => ({ id, score: reply[`q${i}`]?.score ?? 0 })).sort((a, b) => b.score - a.score);
}

/**
 * Questions this member can still answer that may be sent to a model: a question is its writer's words, so only the
 * site's own ones and those posted under their name by someone who said yes themselves.
 */
export function openQuestions(db: DatabaseSync, userId: string): OpenQuestion[] {
  return db
    .prepare(
      `SELECT p.id, p.text FROM prompts p
        WHERE p.user_id <> ? AND p.anonymous = 0 AND (p.user_id = ? OR p.user_id IN (${READERS}))
          AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.prompt_id = p.id AND a.user_id = ?)
          AND (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'prompt' AND r.item_id = p.id) < ?
        ORDER BY p.last_activity_at DESC, p.id DESC LIMIT ?`,
    )
    .all(userId, SEED_AUTHOR_ID, userId, HIDDEN_REPORT_THRESHOLD, LOOK_AT) as unknown as OpenQuestion[];
}

const KEPT = 500;

export interface WallOrder {
  learn: (userId: string) => Promise<void>;
  /** Ids of the questions worth suggesting, best first. None until `learn` has finished for the map as it is now. */
  suggest: (userId: string) => number[];
  /** Drops every order. Others may be built on the words of whoever just said no, and a new one costs next to nothing. */
  forget: () => void;
}

/** Remembers each member's order until their map or the open questions change, so coming back costs nothing. */
export function createWallOrder(db: DatabaseSync, decide: Decide): WallOrder {
  const orders = new Map<string, { basis: string; ids: number[] }>();
  const basisOf = (userId: string, questions: readonly OpenQuestion[]): string =>
    `${knownThings(db, userId).map(({ id }) => id).join()} ${questions.map(({ id }) => id).sort((a, b) => a - b).join()}`;
  return {
    async learn(userId) {
      const questions = openQuestions(db, userId);
      const quotes = knownThings(db, userId).map(({ quote }) => quote);
      if (!isReading(db, userId) || quotes.length === 0 || questions.length === 0) return;
      const basis = basisOf(userId, questions);
      if (orders.get(userId)?.basis === basis) return;
      const scored = await orderQuestions(decide, quotes, questions);
      // Someone may have said no, or changed their map, while the model was busy.
      if (!isReading(db, userId) || basisOf(userId, openQuestions(db, userId)) !== basis) return;
      orders.delete(userId);
      orders.set(userId, { basis, ids: scored.filter(({ score }) => score >= WORTH_SUGGESTING).map(({ id }) => id) });
      const [oldest] = orders.keys();
      if (orders.size > KEPT) orders.delete(oldest);
    },
    suggest(userId) {
      const order = orders.get(userId);
      const current = order && isReading(db, userId) && order.basis === basisOf(userId, openQuestions(db, userId));
      return current ? order.ids.slice(0, SUGGESTED) : [];
    },
    forget: () => orders.clear(),
  };
}
