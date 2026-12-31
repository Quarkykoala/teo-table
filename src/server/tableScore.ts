/**
 * How two finished table answers relate, judged by a decision model instead of by counting shared words (spec 010).
 * Drafts are never read: while people type, the meter is always `tableMeter`. A reported table is never read either.
 */

import type { DatabaseSync } from 'node:sqlite';
import { BACKGROUND_MS, type Decide } from './decide.ts';
import { ROOM_SEAT_REPORT_ITEM_TYPE, TABLE_SEAT_REPORT_ITEM_TYPE } from './tableSafety.ts';

const LEVELS = [
  'They clash, or at least one of them says nothing real',
  'Both are real answers, but about unrelated things and in a different spirit',
  'Different answers with a mood, value or way of seeing things in common',
  'Close: they care about the same kind of thing, or one answer would delight the other person',
  'Two people who clearly feel the same way about this, even if the words are different',
];

/** 0 to 100 in steps of 10, like the word meter. */
export async function scoreAnswers(decide: Decide, prompt: string, a: string, b: string): Promise<number | null> {
  const ask = (one: string, two: string) => ({
    type: 'score' as const,
    instructions: `Two strangers answered the same question. How well do their answers go together? One wrote: "${one}". The other wrote: "${two}".`,
    criteria: LEVELS,
  });
  // Asked from both chairs, so neither person's place at the table matters.
  const reply = await decide(`The question on the table was: "${prompt}"`, { ab: ask(a, b), ba: ask(b, a) }, BACKGROUND_MS);
  const scores = [reply.ab?.score, reply.ba?.score].filter((score) => score !== undefined);
  if (scores.length === 0) return null;
  const mean = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  return Math.min(100, Math.max(0, Math.round((mean / (LEVELS.length - 1)) * 10) * 10));
}

/** Scores a table both people have finished, once. Until then, or if it fails, the word meter stands. */
export async function scoreTable(db: DatabaseSync, decide: Decide, tableId: string): Promise<void> {
  const find = () =>
    db
      .prepare(
        `SELECT t.prompt, a.answer_body AS a, b.answer_body AS b
           FROM tables t JOIN table_seats a ON a.table_id = t.id JOIN table_seats b ON b.table_id = t.id AND b.id > a.id
          WHERE t.id = ? AND t.kind = 'two' AND t.revealed_at IS NOT NULL AND t.meter IS NULL
            AND a.answer_body IS NOT NULL AND b.answer_body IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.item_type IN (?, ?) AND r.item_id IN (a.id, b.id))`,
      )
      .get(tableId, TABLE_SEAT_REPORT_ITEM_TYPE, ROOM_SEAT_REPORT_ITEM_TYPE) as { prompt: string; a: string; b: string } | undefined;
  const table = find();
  if (!table) return;
  const meter = await scoreAnswers(decide, table.prompt, table.a, table.b);
  if (meter !== null && find()) db.prepare('UPDATE tables SET meter = ? WHERE id = ?').run(meter, tableId);
}
