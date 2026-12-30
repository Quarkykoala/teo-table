import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { PostInput } from '../types.ts';
import { roomInviteFor, type RoomInviteState } from './rooms.ts';
import { tableMeter } from './tableMeter.ts';
import { TABLE_PROMPTS } from './tablePrompts.ts';
import { hasReportedSeat, isTableBlocked, TABLE_SEAT_REPORT_ITEM_TYPE } from './tableSafety.ts';
import { ISO_COUNTRY_CODES } from './validation.ts';

export {
  isTableBlocked,
  ROOM_SEAT_REPORT_ITEM_TYPE,
  TABLE_REPORT_BLOCK_THRESHOLD,
  TABLE_SEAT_REPORT_ITEM_TYPE,
  tableReportDistinctCount,
} from './tableSafety.ts';

export const TABLE_TTL_MS = 15 * 60_000;
export const QUEUE_TTL_MS = 10 * 60_000;
export const QUEUE_EXPIRED_NOTICE_MS = 60 * 60_000;
export const TABLE_RECENT_WINDOW_MS = 30 * 60_000;
export const TABLE_DRAFT_MAX_LENGTH = 2000;
export const TABLE_DRAFT_INTERVAL_MS = 1_000;

export interface TableAnswerView {
  body: string;
  composeMs: number;
}

export interface TableView {
  id: string;
  prompt: string;
  myCountry: string;
  partnerCountry: string;
  expiresAt: number;
  mySubmitted: boolean;
  partnerSubmitted: boolean;
  meter: number | null;
  revealed: boolean;
  expired: boolean;
  myAnswer: TableAnswerView | null;
  partnerAnswer: TableAnswerView | null;
  /** The room offer after the reveal (spec 007); null when no room is offered to this viewer. */
  roomInvite: RoomInviteState | null;
}

interface DraftEntry {
  text: string;
}

interface RecentDraft {
  at: number;
  meter: number | null;
}

export interface TableDraftStore {
  drafts: Map<string, DraftEntry>;
  recent: Map<string, RecentDraft>;
}

export function createTableDraftStore(): TableDraftStore {
  return { drafts: new Map(), recent: new Map() };
}

interface TableRow {
  id: string;
  prompt: string;
  created_at: number;
  expires_at: number;
  revealed_at: number | null;
  /** What a model made of the finished answers (spec 010). Null: the word meter. */
  meter: number | null;
}

interface SeatRow {
  id: number;
  table_id: string;
  user_id: string;
  country: string;
  answer_body: string | null;
  compose_ms: number;
  submitted_at: number | null;
}

export type TableError = { ok: false; status: number; error: string };

export type JoinTableResult =
  | { ok: true; status: 'waiting' }
  | { ok: true; status: 'seated'; table: TableView }
  | TableError;

export type CurrentTableResult =
  | { status: 'none'; queueExpired?: boolean }
  | { status: 'waiting' }
  | { status: 'seated'; table: TableView };

export type SubmitDraftResult = { ok: true; meter: number | null } | TableError;

export type SubmitAnswerResult = { ok: true; table: TableView } | TableError;

export type ReportTableResult = { ok: true; reported: true } | TableError;

export interface SubmitTableDraftInput {
  userId: string;
  tableId: string;
  text: unknown;
}

export interface SubmitTableAnswerInput extends PostInput {
  userId: string;
  tableId: string;
}

function draftKey(tableId: string, userId: string): string {
  return `${tableId}:${userId}`;
}

/** Drops every unsent draft of someone who deleted their account. */
export function forgetUserDrafts(store: TableDraftStore, userId: string): void {
  for (const map of [store.drafts, store.recent]) {
    for (const key of [...map.keys()]) {
      if (key.endsWith(`:${userId}`)) {
        map.delete(key);
      }
    }
  }
}

function clearUserDraft(store: TableDraftStore | undefined, tableId: string, userId: string): void {
  if (!store) {
    return;
  }
  const key = draftKey(tableId, userId);
  store.drafts.delete(key);
  store.recent.delete(key);
}

function clearTableDrafts(store: TableDraftStore | undefined, tableId: string): void {
  if (!store) {
    return;
  }
  const prefix = `${tableId}:`;
  for (const key of [...store.drafts.keys()]) {
    if (key.startsWith(prefix)) {
      store.drafts.delete(key);
    }
  }
  for (const key of [...store.recent.keys()]) {
    if (key.startsWith(prefix)) {
      store.recent.delete(key);
    }
  }
}

function selectTableById(db: DatabaseSync, tableId: string): TableRow | null {
  const row = db
    .prepare("SELECT id, prompt, created_at, expires_at, revealed_at, meter FROM tables WHERE id = ? AND kind = 'two'")
    .get(tableId) as unknown as TableRow | undefined;
  return row ?? null;
}

function selectSeats(db: DatabaseSync, tableId: string): SeatRow[] {
  return db
    .prepare(
      `SELECT id, table_id, user_id, country, answer_body, compose_ms, submitted_at
         FROM table_seats
        WHERE table_id = ?
        ORDER BY id ASC`,
    )
    .all(tableId) as unknown as SeatRow[];
}

function findActiveTableRow(db: DatabaseSync, userId: string, now: number): TableRow | null {
  const row = db
    .prepare(
      `SELECT t.id, t.prompt, t.created_at, t.expires_at, t.revealed_at, t.meter
         FROM tables t
         JOIN table_seats s ON s.table_id = t.id
        WHERE s.user_id = ? AND t.kind = 'two' AND t.revealed_at IS NULL AND t.expires_at > ?
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT 1`,
    )
    .get(userId, now) as unknown as TableRow | undefined;
  return row ?? null;
}

const queueExpiredNotices = new WeakMap<DatabaseSync, Map<string, number>>();

function expiredNoticesFor(db: DatabaseSync): Map<string, number> {
  let notices = queueExpiredNotices.get(db);
  if (!notices) {
    notices = new Map();
    queueExpiredNotices.set(db, notices);
  }
  return notices;
}

function pruneExpiredNotices(notices: Map<string, number>, now: number): void {
  for (const [userId, purgedAt] of notices) {
    if (now - purgedAt >= QUEUE_EXPIRED_NOTICE_MS) {
      notices.delete(userId);
    }
  }
}

function clearExpiredNotice(db: DatabaseSync, userId: string): void {
  expiredNoticesFor(db).delete(userId);
}

function purgeStaleQueue(db: DatabaseSync, now: number): void {
  const cutoff = now - QUEUE_TTL_MS;
  const purged = db
    .prepare('SELECT user_id AS userId FROM table_queue WHERE joined_at <= ?')
    .all(cutoff) as unknown as Array<{ userId: string }>;
  const notices = expiredNoticesFor(db);
  pruneExpiredNotices(notices, now);
  if (purged.length === 0) {
    return;
  }
  db.prepare('DELETE FROM table_queue WHERE joined_at <= ?').run(cutoff);
  for (const row of purged) {
    notices.set(row.userId, now);
  }
}

function buildTableView(
  db: DatabaseSync,
  drafts: TableDraftStore | undefined,
  table: TableRow,
  userId: string,
  now: number,
): TableView | null {
  const seats = selectSeats(db, table.id);
  const mySeat = seats.find((seat) => seat.user_id === userId);
  const partnerSeat = seats.find((seat) => seat.user_id !== userId);
  if (!mySeat || !partnerSeat) {
    return null;
  }

  const revealed = table.revealed_at !== null;
  const expired = !revealed && now >= Number(table.expires_at);
  if (expired) {
    clearTableDrafts(drafts, table.id);
  }

  const reported = hasReportedSeat(db, userId, Number(partnerSeat.id));

  const useDrafts = !revealed && !expired;
  const myDraft = useDrafts ? (drafts?.drafts.get(draftKey(table.id, userId))?.text ?? '') : '';
  const partnerDraft = useDrafts
    ? (drafts?.drafts.get(draftKey(table.id, partnerSeat.user_id))?.text ?? '')
    : '';
  const myText = mySeat.answer_body ?? myDraft;
  const partnerText = partnerSeat.answer_body ?? partnerDraft;
  const meter = table.meter === null ? tableMeter(myText, partnerText) : Number(table.meter);

  const mySubmitted = mySeat.submitted_at !== null;
  const partnerSubmitted = partnerSeat.submitted_at !== null;
  const myAnswer: TableAnswerView | null =
    mySubmitted && mySeat.answer_body !== null
      ? { body: mySeat.answer_body, composeMs: Number(mySeat.compose_ms) }
      : null;
  const partnerAnswer: TableAnswerView | null =
    revealed && !reported && partnerSeat.answer_body !== null
      ? { body: partnerSeat.answer_body, composeMs: Number(partnerSeat.compose_ms) }
      : null;

  return {
    id: table.id,
    prompt: table.prompt,
    myCountry: mySeat.country,
    partnerCountry: partnerSeat.country,
    expiresAt: Number(table.expires_at),
    mySubmitted,
    partnerSubmitted,
    meter,
    revealed,
    expired,
    myAnswer,
    partnerAnswer,
    roomInvite: roomInviteFor(db, table, Number(partnerSeat.id), userId, now),
  };
}

export function joinTable(
  db: DatabaseSync,
  userId: string,
  now: number,
  drafts?: TableDraftStore,
): JoinTableResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const user = db
      .prepare('SELECT country, banned_at AS bannedAt FROM users WHERE id = ?')
      .get(userId) as unknown as { country: string | null; bannedAt: number | null } | undefined;
    if (!user || user.bannedAt !== null) {
      db.exec('ROLLBACK');
      return { ok: false, status: 403, error: 'This account cannot join tables.' };
    }
    if (isTableBlocked(db, userId)) {
      db.exec('ROLLBACK');
      return { ok: false, status: 403, error: 'You cannot join tables right now.' };
    }
    const country = typeof user.country === 'string' ? user.country.trim().toUpperCase() : '';
    if (!country || !ISO_COUNTRY_CODES.has(country)) {
      db.exec('ROLLBACK');
      return { ok: false, status: 400, error: 'Choose your country before joining a table.' };
    }

    const active = findActiveTableRow(db, userId, now);
    if (active) {
      const view = buildTableView(db, drafts, active, userId, now);
      db.exec('COMMIT');
      if (!view) {
        return { ok: false, status: 404, error: 'Table not found.' };
      }
      return { ok: true, status: 'seated', table: view };
    }

    purgeStaleQueue(db, now);
    clearExpiredNotice(db, userId);

    const queued = db.prepare('SELECT 1 AS found FROM table_queue WHERE user_id = ?').get(userId);
    if (queued) {
      db.exec('COMMIT');
      return { ok: true, status: 'waiting' };
    }

    const candidates = db
      .prepare(
        `SELECT q.user_id AS userId, u.country AS country
           FROM table_queue q
           JOIN users u ON u.id = q.user_id
          WHERE q.user_id <> ?
            AND u.country IS NOT NULL
            AND u.banned_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM pair_blocks b
               WHERE (b.blocker_id = ? AND b.blocked_id = q.user_id)
                  OR (b.blocker_id = q.user_id AND b.blocked_id = ?)
            )
            AND NOT EXISTS (
              SELECT 1 FROM table_seats s
                JOIN tables t ON t.id = s.table_id
               WHERE s.user_id = q.user_id
                 AND t.kind = 'two'
                 AND t.revealed_at IS NULL
                 AND t.expires_at > ?
            )
          ORDER BY q.joined_at ASC, q.user_id ASC
          LIMIT 20`,
      )
      .all(userId, userId, userId, now) as unknown as Array<{ userId: string; country: string }>;

    const candidate = candidates.find((row) => !isTableBlocked(db, row.userId));
    if (candidate) {
      const tableId = randomUUID();
      const prompt =
        TABLE_PROMPTS[Math.floor(Math.random() * TABLE_PROMPTS.length)] ??
        'What made you smile today?';
      const expiresAt = now + TABLE_TTL_MS;
      db.prepare(
        'INSERT INTO tables (id, prompt, created_at, expires_at) VALUES (?, ?, ?, ?)',
      ).run(tableId, prompt, now, expiresAt);
      const insertSeat = db.prepare(
        'INSERT INTO table_seats (table_id, user_id, country) VALUES (?, ?, ?)',
      );
      insertSeat.run(tableId, userId, country);
      insertSeat.run(tableId, candidate.userId, candidate.country);
      db.prepare('DELETE FROM table_queue WHERE user_id = ? OR user_id = ?').run(
        userId,
        candidate.userId,
      );
      const table = selectTableById(db, tableId);
      const view = table ? buildTableView(db, drafts, table, userId, now) : null;
      db.exec('COMMIT');
      if (!view) {
        return { ok: false, status: 404, error: 'Table not found.' };
      }
      return { ok: true, status: 'seated', table: view };
    }

    db.prepare(
      `INSERT INTO table_queue (user_id, country, joined_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET country = excluded.country, joined_at = excluded.joined_at`,
    ).run(userId, country, now);
    db.exec('COMMIT');
    return { ok: true, status: 'waiting' };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function leaveQueue(db: DatabaseSync, userId: string, now: number): { left: true } {
  purgeStaleQueue(db, now);
  clearExpiredNotice(db, userId);
  db.prepare('DELETE FROM table_queue WHERE user_id = ?').run(userId);
  return { left: true };
}

export function getCurrentTable(
  db: DatabaseSync,
  userId: string,
  now: number,
  drafts?: TableDraftStore,
): CurrentTableResult {
  const active = findActiveTableRow(db, userId, now);
  if (active) {
    const view = buildTableView(db, drafts, active, userId, now);
    if (view) {
      return { status: 'seated', table: view };
    }
  }

  purgeStaleQueue(db, now);
  const queued = db.prepare('SELECT 1 AS found FROM table_queue WHERE user_id = ?').get(userId);
  if (queued) {
    return { status: 'waiting' };
  }

  const notices = expiredNoticesFor(db);
  const purgedAt = notices.get(userId);
  if (purgedAt !== undefined) {
    notices.delete(userId);
    if (now - purgedAt < QUEUE_EXPIRED_NOTICE_MS) {
      return { status: 'none', queueExpired: true };
    }
  }

  const recent = db
    .prepare(
      `SELECT t.id, t.prompt, t.created_at, t.expires_at, t.revealed_at, t.meter
         FROM tables t
         JOIN table_seats s ON s.table_id = t.id
        WHERE s.user_id = ?
          AND t.kind = 'two'
          AND (
            (t.revealed_at IS NOT NULL AND t.revealed_at >= ?)
            OR (t.revealed_at IS NULL AND t.expires_at <= ? AND t.expires_at >= ?)
          )
        ORDER BY COALESCE(t.revealed_at, t.expires_at) DESC, t.created_at DESC
        LIMIT 1`,
    )
    .get(userId, now - TABLE_RECENT_WINDOW_MS, now, now - TABLE_RECENT_WINDOW_MS) as unknown as
    | TableRow
    | undefined;
  if (recent) {
    const view = buildTableView(db, drafts, recent, userId, now);
    if (view) {
      return { status: 'seated', table: view };
    }
  }
  return { status: 'none' };
}

export function submitDraft(
  db: DatabaseSync,
  drafts: TableDraftStore,
  input: SubmitTableDraftInput,
  now: number,
): SubmitDraftResult {
  const table = selectTableById(db, input.tableId);
  if (!table) {
    return { ok: false, status: 404, error: 'Table not found.' };
  }
  const seats = selectSeats(db, table.id);
  const mySeat = seats.find((seat) => seat.user_id === input.userId);
  const partnerSeat = seats.find((seat) => seat.user_id !== input.userId);
  if (!mySeat || !partnerSeat) {
    return { ok: false, status: 404, error: 'Table not found.' };
  }
  if (table.revealed_at !== null) {
    return { ok: false, status: 409, error: 'This table has already been revealed.' };
  }
  if (now >= Number(table.expires_at)) {
    clearTableDrafts(drafts, table.id);
    return { ok: false, status: 409, error: 'This table has expired.' };
  }
  if (typeof input.text !== 'string') {
    return { ok: false, status: 400, error: 'Draft must be text.' };
  }
  if (input.text.length > TABLE_DRAFT_MAX_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: `Keep your draft under ${TABLE_DRAFT_MAX_LENGTH} characters.`,
    };
  }

  const key = draftKey(table.id, input.userId);
  const recent = drafts.recent.get(key);
  if (recent && now - recent.at < TABLE_DRAFT_INTERVAL_MS) {
    return { ok: true, meter: recent.meter };
  }

  drafts.drafts.set(key, { text: input.text });
  const myText = mySeat.answer_body ?? input.text;
  const partnerText =
    partnerSeat.answer_body ??
    drafts.drafts.get(draftKey(table.id, partnerSeat.user_id))?.text ??
    '';
  const meter = tableMeter(myText, partnerText);
  drafts.recent.set(key, { at: now, meter });
  return { ok: true, meter };
}

export function submitAnswer(
  db: DatabaseSync,
  input: SubmitTableAnswerInput,
  now: number,
  drafts?: TableDraftStore,
): SubmitAnswerResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const table = selectTableById(db, input.tableId);
    if (!table) {
      db.exec('ROLLBACK');
      return { ok: false, status: 404, error: 'Table not found.' };
    }
    const seats = selectSeats(db, table.id);
    const mySeat = seats.find((seat) => seat.user_id === input.userId);
    const partnerSeat = seats.find((seat) => seat.user_id !== input.userId);
    if (!mySeat || !partnerSeat) {
      db.exec('ROLLBACK');
      return { ok: false, status: 404, error: 'Table not found.' };
    }
    if (table.revealed_at !== null) {
      db.exec('ROLLBACK');
      return { ok: false, status: 409, error: 'This table has already been revealed.' };
    }
    if (now >= Number(table.expires_at)) {
      clearTableDrafts(drafts, table.id);
      db.exec('ROLLBACK');
      return { ok: false, status: 409, error: 'This table has expired.' };
    }
    if (mySeat.submitted_at !== null) {
      db.exec('ROLLBACK');
      return { ok: false, status: 409, error: 'You already answered this table.' };
    }

    db.prepare(
      'UPDATE table_seats SET answer_body = ?, compose_ms = ?, submitted_at = ? WHERE id = ?',
    ).run(input.text, input.composeMs, now, Number(mySeat.id));
    clearUserDraft(drafts, table.id, input.userId);

    const partnerSubmitted = partnerSeat.submitted_at !== null;
    if (partnerSubmitted) {
      db.prepare('UPDATE tables SET revealed_at = ? WHERE id = ? AND revealed_at IS NULL').run(
        now,
        table.id,
      );
      clearTableDrafts(drafts, table.id);
    }

    const updated = selectTableById(db, table.id);
    const view = updated ? buildTableView(db, drafts, updated, input.userId, now) : null;
    if (!view) {
      db.exec('ROLLBACK');
      return { ok: false, status: 404, error: 'Table not found.' };
    }
    db.exec('COMMIT');
    return { ok: true, table: view };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function reportTablePartner(
  db: DatabaseSync,
  input: { userId: string; tableId: string },
  now: number,
): ReportTableResult {
  const table = selectTableById(db, input.tableId);
  if (!table) {
    return { ok: false, status: 404, error: 'Table not found.' };
  }
  const seats = selectSeats(db, table.id);
  const mySeat = seats.find((seat) => seat.user_id === input.userId);
  const partnerSeat = seats.find((seat) => seat.user_id !== input.userId);
  if (!mySeat || !partnerSeat) {
    return { ok: false, status: 404, error: 'Table not found.' };
  }
  db.prepare(
    'INSERT OR IGNORE INTO reports (item_type, item_id, user_id, created_at) VALUES (?, ?, ?, ?)',
  ).run(TABLE_SEAT_REPORT_ITEM_TYPE, Number(partnerSeat.id), input.userId, now);
  return { ok: true, reported: true };
}
