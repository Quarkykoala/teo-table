/** One shared Wall thread per date in the drop time zone (growth playbook, section c). */
import type { DatabaseSync } from 'node:sqlite';
import { calendarDay, nextMidnight } from './dropSchedule.ts';
import { SEED_AUTHOR_ID, SEED_AUTHOR_NAME } from './seed.ts';
import { TABLE_PROMPTS } from './tablePrompts.ts';
import { createPrompt, isPromptHidden } from './wall.ts';

/** Run on startup and at midnight. Only publish today's question, even after downtime. */
export function publishDailyPrompt(db: DatabaseSync, now: number, timeZone: string): void {
  const day = calendarDay(now, timeZone);
  db.exec('BEGIN IMMEDIATE');
  try {
    const claimed = db.prepare('INSERT OR IGNORE INTO daily_prompts (day) VALUES (?)').run(day);
    if (claimed.changes) {
      db.prepare('INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run(
        SEED_AUTHOR_ID, SEED_AUTHOR_NAME, now,
      );
      const text = TABLE_PROMPTS[day % TABLE_PROMPTS.length];
      const prompt = createPrompt(db, {
        userId: SEED_AUTHOR_ID, text, anonymous: false, composeMs: 0, keystrokes: 0,
      }, now);
      db.prepare('UPDATE daily_prompts SET prompt_id = ? WHERE day = ?').run(prompt.id, day);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function getDailyPrompt(db: DatabaseSync, now: number, timeZone: string) {
  const row = db.prepare('SELECT prompt_id AS id FROM daily_prompts WHERE day = ?')
    .get(calendarDay(now, timeZone));
  const id = Number(row?.id);
  return {
    promptId: id && !isPromptHidden(db, id) ? id : null,
    refreshAt: nextMidnight(now, timeZone),
  };
}

export function startDailyPrompts(db: DatabaseSync, timeZone: string): { stop: () => void } {
  let timer: ReturnType<typeof setTimeout>;
  const run = (): void => {
    const now = Date.now();
    try {
      publishDailyPrompt(db, now, timeZone);
      timer = setTimeout(run, Math.max(1, nextMidnight(now, timeZone) - Date.now()));
    } catch (error) {
      console.warn('[daily prompt] retrying in a minute:', error instanceof Error ? error.name : 'unknown error');
      timer = setTimeout(run, 60_000);
    }
    timer.unref();
  };
  run();
  return { stop: () => clearTimeout(timer) };
}
