/**
 * Notes for whoever moderates the wall (spec 010). A model marks public posts that look like an insult, a threat, a
 * scam or spam. That is all it does: nothing is hidden, nobody is told, and only a person decides what happens next.
 * The model gets the words of the post alone, never who wrote it or whether it was anonymous.
 */

import type { DatabaseSync } from 'node:sqlite';
import { BACKGROUND_MS, type Decide, type Question } from './decide.ts';

export type FlagKind = 'insult' | 'threat' | 'scam' | 'spam';

const levels = (no: string, maybe: string, yes: string): string[] => [no, maybe, yes];
const KINDS: Record<FlagKind, Question> = {
  insult: {
    type: 'score',
    instructions: 'Does this post insult, mock or degrade another person or a group of people?',
    criteria: levels(
      'No. This includes joking about oneself, complaining about things or habits, telling about an insult one received, and strong opinions',
      'It is harsh towards someone, but could be teasing',
      'Yes: name-calling, hateful words, crude sexual remarks about someone, or telling someone they are worthless',
    ),
  },
  threat: {
    type: 'score',
    instructions: 'Does this post threaten or try to frighten another person?',
    criteria: levels(
      'No. This includes figures of speech, films, games and stories, and things that frighten the writer',
      'It could be read as a warning to someone',
      'Yes: it says or hints that someone will be hurt, followed, exposed or punished',
    ),
  },
  scam: {
    type: 'score',
    instructions: 'Does this post try to get money, investments, codes or private details out of people?',
    criteria: levels(
      'No. This includes talking about money, being poor, prices, or having been scammed',
      'It leads towards money or private details without asking',
      'Yes: easy profits, urgent requests for money, gifts to be paid for, or asking for codes, passwords or bank details',
    ),
  },
  spam: {
    type: 'score',
    instructions: 'Is this post an advert, or meaningless repeated text?',
    criteria: levels(
      'No. This includes recommending something they love, and mentioning their own work or hobby',
      'It promotes something of theirs more than it says anything',
      'Yes: it sells or promotes a product, channel or service, asks for followers, or repeats nonsense',
    ),
  },
};
const FLAG_AT = 1.1;

export interface Flag {
  kind: FlagKind;
  score: number;
}

/** The most serious thing found in a post, or null. */
export async function reviewPost(decide: Decide, text: string): Promise<Flag | null> {
  const reply = await decide(`A post on a public wall where people answer questions about themselves:\n"${text}"`, KINDS, BACKGROUND_MS);
  const [worst] = (Object.keys(KINDS) as FlagKind[])
    .map((kind) => ({ kind, score: reply[kind]?.score ?? 0 }))
    .sort((a, b) => b.score - a.score);
  return worst.score >= FLAG_AT ? worst : null;
}

const column = (type: 'prompt' | 'answer'): string => `${type}_id`;

/** Reads one post and leaves a note if it needs a look. The post itself is never touched. */
export async function flagPost(db: DatabaseSync, decide: Decide, type: 'prompt' | 'answer', id: number, now: () => number): Promise<void> {
  const text = () => (db.prepare(`SELECT text FROM ${type}s WHERE id = ?`).get(id) as { text: string } | undefined)?.text;
  const before = text();
  const flag = before === undefined ? null : await reviewPost(decide, before);
  // It may have been deleted while the model read it.
  if (!flag || text() === undefined) return;
  db.prepare(`INSERT OR IGNORE INTO wall_flags (${column(type)}, kind, score, created_at) VALUES (?, ?, ?, ?)`).run(
    id, flag.kind, flag.score, now(),
  );
}

export interface FlaggedPost extends Flag {
  type: 'prompt' | 'answer';
  id: number;
  text: string;
  at: number;
}

/** What still needs a person, the clearest first. */
export function listFlagged(db: DatabaseSync): FlaggedPost[] {
  return db
    .prepare(
      `SELECT CASE WHEN f.prompt_id IS NULL THEN 'answer' ELSE 'prompt' END AS type,
              COALESCE(f.prompt_id, f.answer_id) AS id, f.kind, f.score, COALESCE(p.text, a.text) AS text, f.created_at AS at
         FROM wall_flags f LEFT JOIN prompts p ON p.id = f.prompt_id LEFT JOIN answers a ON a.id = f.answer_id
        WHERE f.reviewed_at IS NULL ORDER BY f.score DESC, f.id`,
    )
    .all() as unknown as FlaggedPost[];
}

/** A person looked at it and it is fine. False when there was nothing to clear. */
export function clearFlag(db: DatabaseSync, type: 'prompt' | 'answer', id: number, now: number): boolean {
  return Number(
    db.prepare(`UPDATE wall_flags SET reviewed_at = ? WHERE ${column(type)} = ? AND reviewed_at IS NULL`).run(now, id).changes,
  ) > 0;
}
