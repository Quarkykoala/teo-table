import type { DatabaseSync } from 'node:sqlite';
import type {
  InputMethod,
  MeAnswer,
  MePosts,
  PostInput,
  ReportItemType,
  ReportResult,
  WallAnswer,
  WallPage,
  WallPrompt,
} from '../types.ts';
import { authorName, getDisplayName } from './users.ts';

export const HIDDEN_REPORT_THRESHOLD = 3;

interface PromptRow {
  id: number;
  text: string;
  anonymous: number;
  compose_ms: number;
  keystrokes: number;
  spoken_ms: number;
  spoken_chars: number;
  created_at: number;
  display_name: string | null;
  report_count: number;
}

interface AnswerRow {
  id: number;
  prompt_id: number;
  user_id: string;
  text: string;
  anonymous: number;
  compose_ms: number;
  keystrokes: number;
  spoken_ms: number;
  spoken_chars: number;
  created_at: number;
  display_name: string | null;
  report_count: number;
}

interface OwnAnswerRow {
  id: number;
  prompt_id: number;
  prompt_text: string;
  text: string;
  anonymous: number;
  compose_ms: number;
  keystrokes: number;
  spoken_ms: number;
  spoken_chars: number;
  created_at: number;
}

export interface WallQuery {
  before?: number;
  limit: number;
}

export interface CreatePromptInput extends PostInput {
  userId: string;
}

export interface CreateAnswerInput extends PostInput {
  userId: string;
  promptId: number;
}

export interface ReportInput {
  userId: string;
  itemType: ReportItemType;
  itemId: number;
}

const PROMPT_SELECT = `
  SELECT p.id, p.text, p.anonymous, p.compose_ms, p.keystrokes, p.spoken_ms, p.spoken_chars, p.created_at,
         u.display_name,
         (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'prompt' AND r.item_id = p.id) AS report_count
  FROM prompts p
  JOIN users u ON u.id = p.user_id
`;

const ANSWER_SELECT = `
  SELECT a.id, a.prompt_id, a.user_id, a.text, a.anonymous, a.compose_ms, a.keystrokes, a.spoken_ms, a.spoken_chars, a.created_at,
         u.display_name,
         (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'answer' AND r.item_id = a.id) AS report_count
  FROM answers a
  JOIN users u ON u.id = a.user_id
`;

export function countReports(
  db: DatabaseSync,
  itemType: ReportItemType,
  itemId: number,
): number {
  const row = db
    .prepare('SELECT COUNT(*) AS count FROM reports WHERE item_type = ? AND item_id = ?')
    .get(itemType, itemId) as unknown as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

/** Mostly dictated → spoken; some dictation then edited by hand → mixed. */
export function inputMethodOf(spokenChars: number, textLength: number): InputMethod {
  if (spokenChars <= 0) {
    return 'typed';
  }
  return spokenChars * 2 >= textLength ? 'spoken' : 'mixed';
}

function toWallAnswer(row: AnswerRow): WallAnswer {
  return {
    id: row.id,
    author: authorName(row.anonymous === 1, row.display_name),
    anonymous: row.anonymous === 1,
    text: row.text,
    createdAt: new Date(row.created_at).toISOString(),
    composeMs: row.compose_ms,
    keystrokes: row.keystrokes,
    spokenMs: row.spoken_ms,
    inputMethod: inputMethodOf(row.spoken_chars, row.text.length),
  };
}

function selectAnswers(db: DatabaseSync, promptId: number, viewerId?: string): WallAnswer[] {
  const rows = db
    .prepare(`${ANSWER_SELECT} WHERE a.prompt_id = ? ORDER BY a.id ASC`)
    .all(promptId) as unknown as AnswerRow[];

  return rows
    .filter(
      (row) => row.report_count < HIDDEN_REPORT_THRESHOLD || row.user_id === viewerId,
    )
    .map(toWallAnswer);
}

function toWallPrompt(db: DatabaseSync, row: PromptRow, viewerId?: string): WallPrompt {
  const answers = selectAnswers(db, row.id, viewerId);
  return {
    id: row.id,
    author: authorName(row.anonymous === 1, row.display_name),
    anonymous: row.anonymous === 1,
    text: row.text,
    createdAt: new Date(row.created_at).toISOString(),
    composeMs: row.compose_ms,
    keystrokes: row.keystrokes,
    spokenMs: row.spoken_ms,
    inputMethod: inputMethodOf(row.spoken_chars, row.text.length),
    answerCount: answers.length,
    answers,
  };
}

function hasOlderPrompts(db: DatabaseSync, beforeId: number): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS found FROM prompts p
       WHERE p.id < ?
         AND (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'prompt' AND r.item_id = p.id) < ?
       LIMIT 1`,
    )
    .get(beforeId, HIDDEN_REPORT_THRESHOLD);
  return row !== undefined;
}

export function listWall(db: DatabaseSync, query: WallQuery): WallPage {
  const params: number[] = [HIDDEN_REPORT_THRESHOLD];
  let sql = `${PROMPT_SELECT}
    WHERE (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'prompt' AND r.item_id = p.id) < ?`;
  if (query.before !== undefined) {
    sql += ' AND p.id < ?';
    params.push(query.before);
  }
  sql += ' ORDER BY p.id DESC LIMIT ?';
  params.push(query.limit);

  const rows = db.prepare(sql).all(...params) as unknown as PromptRow[];
  const prompts = rows.map((row) => toWallPrompt(db, row));
  const lastPrompt = prompts.length > 0 ? prompts[prompts.length - 1] : undefined;
  const nextBefore =
    prompts.length === query.limit && lastPrompt && hasOlderPrompts(db, lastPrompt.id)
      ? lastPrompt.id
      : null;

  return { prompts, nextBefore };
}

export function getPromptById(db: DatabaseSync, promptId: number): WallPrompt | null {
  const row = db
    .prepare(
      `${PROMPT_SELECT}
       WHERE p.id = ?
         AND (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'prompt' AND r.item_id = p.id) < ?`,
    )
    .get(promptId, HIDDEN_REPORT_THRESHOLD) as unknown as PromptRow | undefined;

  if (!row) {
    return null;
  }
  return toWallPrompt(db, row);
}

export function isPromptHidden(db: DatabaseSync, promptId: number): boolean {
  return countReports(db, 'prompt', promptId) >= HIDDEN_REPORT_THRESHOLD;
}

export function createPrompt(
  db: DatabaseSync,
  input: CreatePromptInput,
  now: number,
): WallPrompt {
  const result = db
    .prepare(
      `INSERT INTO prompts (user_id, text, anonymous, compose_ms, keystrokes, spoken_ms, spoken_chars, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.userId,
      input.text,
      input.anonymous ? 1 : 0,
      input.composeMs,
      input.keystrokes,
      input.spokenMs ?? 0,
      input.spokenChars ?? 0,
      now,
    );

  return {
    id: Number(result.lastInsertRowid),
    author: authorName(input.anonymous, getDisplayName(db, input.userId)),
    anonymous: input.anonymous,
    text: input.text,
    createdAt: new Date(now).toISOString(),
    composeMs: input.composeMs,
    keystrokes: input.keystrokes,
    spokenMs: input.spokenMs ?? 0,
    inputMethod: inputMethodOf(input.spokenChars ?? 0, input.text.length),
    answerCount: 0,
    answers: [],
  };
}

export function createAnswer(
  db: DatabaseSync,
  input: CreateAnswerInput,
  now: number,
): WallAnswer | null {
  const prompt = db.prepare('SELECT id FROM prompts WHERE id = ?').get(input.promptId);
  if (!prompt || isPromptHidden(db, input.promptId)) {
    return null;
  }

  const result = db
    .prepare(
      `INSERT INTO answers (prompt_id, user_id, text, anonymous, compose_ms, keystrokes, spoken_ms, spoken_chars, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.promptId,
      input.userId,
      input.text,
      input.anonymous ? 1 : 0,
      input.composeMs,
      input.keystrokes,
      input.spokenMs ?? 0,
      input.spokenChars ?? 0,
      now,
    );

  return {
    id: Number(result.lastInsertRowid),
    author: authorName(input.anonymous, getDisplayName(db, input.userId)),
    anonymous: input.anonymous,
    text: input.text,
    createdAt: new Date(now).toISOString(),
    composeMs: input.composeMs,
    keystrokes: input.keystrokes,
    spokenMs: input.spokenMs ?? 0,
    inputMethod: inputMethodOf(input.spokenChars ?? 0, input.text.length),
  };
}

export function reportItem(
  db: DatabaseSync,
  input: ReportInput,
  now: number,
): ReportResult | null {
  const exists =
    input.itemType === 'prompt'
      ? db.prepare('SELECT 1 AS found FROM prompts WHERE id = ?').get(input.itemId)
      : db.prepare('SELECT 1 AS found FROM answers WHERE id = ?').get(input.itemId);
  if (!exists) {
    return null;
  }

  db.prepare(
    'INSERT OR IGNORE INTO reports (item_type, item_id, user_id, created_at) VALUES (?, ?, ?, ?)',
  ).run(input.itemType, input.itemId, input.userId, now);

  const reportCount = countReports(db, input.itemType, input.itemId);
  return { hidden: reportCount >= HIDDEN_REPORT_THRESHOLD, reportCount };
}

export function listOwnPosts(db: DatabaseSync, userId: string): MePosts {
  const promptRows = db
    .prepare(`${PROMPT_SELECT} WHERE p.user_id = ? ORDER BY p.id DESC`)
    .all(userId) as unknown as PromptRow[];

  const prompts = promptRows.map((row) => ({
    ...toWallPrompt(db, row, userId),
    hidden: row.report_count >= HIDDEN_REPORT_THRESHOLD,
  }));

  const answerRows = db
    .prepare(
      `SELECT a.id, a.prompt_id, p.text AS prompt_text, a.text, a.anonymous,
              a.compose_ms, a.keystrokes, a.spoken_ms, a.spoken_chars, a.created_at
       FROM answers a
       JOIN prompts p ON p.id = a.prompt_id
       WHERE a.user_id = ?
       ORDER BY a.id DESC`,
    )
    .all(userId) as unknown as OwnAnswerRow[];

  const displayName = getDisplayName(db, userId);
  const answers: MeAnswer[] = answerRows.map((row) => ({
    id: row.id,
    author: authorName(row.anonymous === 1, displayName),
    anonymous: row.anonymous === 1,
    text: row.text,
    createdAt: new Date(row.created_at).toISOString(),
    composeMs: row.compose_ms,
    keystrokes: row.keystrokes,
    spokenMs: row.spoken_ms,
    inputMethod: inputMethodOf(row.spoken_chars, row.text.length),
    promptId: row.prompt_id,
    promptText: row.prompt_text,
  }));

  return { prompts, answers };
}

/**
 * Deletes the member's own answer, and any reports against it. Returns false when the answer
 * does not exist or belongs to someone else, so callers can answer 404 either way.
 */
export function deleteOwnAnswer(db: DatabaseSync, userId: string, answerId: number): boolean {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.prepare('DELETE FROM answers WHERE id = ? AND user_id = ?').run(answerId, userId);
    if (Number(result.changes) === 0) {
      db.exec('ROLLBACK');
      return false;
    }
    db.prepare("DELETE FROM reports WHERE item_type = 'answer' AND item_id = ?").run(answerId);
    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Deletes the member's own prompt together with every answer under it (including other
 * members' answers, which have nothing to answer once the prompt is gone) and all reports
 * against them. Returns the number of answers removed, or null when the prompt does not
 * exist or belongs to someone else.
 */
export function deleteOwnPrompt(
  db: DatabaseSync,
  userId: string,
  promptId: number,
): { answersRemoved: number } | null {
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = db.prepare('SELECT 1 AS found FROM prompts WHERE id = ? AND user_id = ?').get(promptId, userId);
    if (!owned) {
      db.exec('ROLLBACK');
      return null;
    }
    db.prepare(
      `DELETE FROM reports
        WHERE item_type = 'answer'
          AND item_id IN (SELECT id FROM answers WHERE prompt_id = ?)`,
    ).run(promptId);
    const answers = db.prepare('DELETE FROM answers WHERE prompt_id = ?').run(promptId);
    db.prepare("DELETE FROM reports WHERE item_type = 'prompt' AND item_id = ?").run(promptId);
    db.prepare('DELETE FROM prompts WHERE id = ?').run(promptId);
    db.exec('COMMIT');
    return { answersRemoved: Number(answers.changes) };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
