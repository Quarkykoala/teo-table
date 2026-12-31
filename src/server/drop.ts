/**
 * The nightly drop (spec 009). Everyone with a saved seat is paired at once by the rarest things on
 * their maps. A drop table is a `tables` row with kind 'drop'; when both people have asked a question,
 * a room (spec 007) opens with those questions as its first messages.
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { computeOverlap, pairDrop } from '../lovemap/matchingEngine.ts';
import { MIN_MAP_NODES } from '../lovemap/questions.ts';
import { checkSafety } from '../lovemap/safetyFilter.ts';
import type { DropSitProblem, DropState, DropTableView, OverlapView, PostInput } from '../types.ts';
import { needsAgreement } from './agreement.ts';
import { DEFAULT_DROP_SCHEDULE, nextDropAt, type DropSchedule } from './dropSchedule.ts';
import { countNodes, loadProfiles, rarityIndexFor, toOverlapView } from './loveMap.ts';
import type { Decide } from './decide.ts';
import { learnMeanings, loadMeaning } from './meaning.ts';
import { canUseRooms, containsContactDetails, openRoomBetween, seatsFor, type RoomError, type SeatRow } from './rooms.ts';
import { addPairBlock, isPairBlocked, TABLE_SEAT_REPORT_ITEM_TYPE } from './tableSafety.ts';

export const DROP_TABLE_TTL_MS = 30 * 60_000;
/** A drop the server slept through for longer than this is called off, not run at a surprising hour. */
export const DROP_GRACE_MS = 10 * 60_000;
export const DROP_CHECK_INTERVAL_MS = 15_000;
const EXPIRED_VISIBLE_MS = 60 * 60_000;
const DROP_PROMPT = 'You met at the nightly drop. Start with the questions you asked each other.';

/** When the member's open room ends, or null. */
function openRoomUntil(db: DatabaseSync, userId: string, now: number): number | null {
  const row = db
    .prepare(
      `SELECT MAX(r.expires_at) AS until FROM rooms r JOIN table_seats s ON s.table_id = r.table_id
        WHERE s.user_id = ? AND r.closed_at IS NULL AND r.expires_at > ?`,
    )
    .get(userId, now) as { until: number | null };
  return row.until === null ? null : Number(row.until);
}

function sitProblem(db: DatabaseSync, userId: string, dropAt: number, now: number): DropSitProblem | null {
  if (countNodes(db, userId) < MIN_MAP_NODES) return 'map';
  const user = db.prepare('SELECT country FROM users WHERE id = ?').get(userId) as { country: string | null };
  if (!user.country) return 'country';
  if (!canUseRooms(db, userId)) return 'blocked';
  const until = openRoomUntil(db, userId, now);
  return until !== null && until > dropAt ? 'room' : null;
}

const SIT_ERRORS: Record<DropSitProblem, string> = {
  map: 'Make your Identity Map first. The drop pairs people by what’s on it.',
  country: 'Choose your country first.',
  blocked: 'You cannot join tables right now.',
  room: 'Your room is still open then. Leave it first if you want a seat.',
};

export function saveSeat(
  db: DatabaseSync,
  userId: string,
  now: number,
  schedule: DropSchedule = DEFAULT_DROP_SCHEDULE,
): { ok: true } | RoomError {
  const dropAt = nextDropAt(now, schedule);
  const problem = sitProblem(db, userId, dropAt, now);
  if (problem) {
    return { ok: false, status: problem === 'blocked' ? 403 : 409, error: SIT_ERRORS[problem] };
  }
  db.prepare(
    `INSERT INTO drop_seats (user_id, drop_at, created_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET drop_at = excluded.drop_at, created_at = excluded.created_at, outcome = NULL`,
  ).run(userId, dropAt, now);
  return { ok: true };
}

export function giveUpSeat(db: DatabaseSync, userId: string): void {
  db.prepare('DELETE FROM drop_seats WHERE user_id = ?').run(userId);
}

/** How long before a drop its people start being compared by meaning (spec 010). */
export const DROP_PREPARE_MS = 10 * 60_000;

/** Finds out ahead of time what the people in the next drop have in common. Whatever is not found by then falls back to words. */
export async function prepareDrop(db: DatabaseSync, decide: Decide, now: number): Promise<number> {
  const seated = db
    .prepare('SELECT user_id AS userId FROM drop_seats WHERE outcome IS NULL AND drop_at > ? AND drop_at <= ? ORDER BY user_id')
    .all(now, now + DROP_PREPARE_MS) as Array<{ userId: string }>;
  return seated.length < 2 ? 0 : learnMeanings(db, decide, seated.map(({ userId }) => userId));
}

/**
 * Seats everyone whose drop has come. Safe to call at any time and from several places. `byMeaning` also uses what
 * `prepareDrop` found; it never asks a model itself.
 */
export function runDueDrops(db: DatabaseSync, now: number, byMeaning = false): { tables: number; unpaired: number } {
  const result = { tables: 0, unpaired: 0 };
  const due = db.prepare('SELECT 1 FROM drop_seats WHERE outcome IS NULL AND drop_at <= ?');
  if (!due.get(now)) {
    return result;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const mark = db.prepare('UPDATE drop_seats SET outcome = ? WHERE user_id = ?');
    db.prepare("UPDATE drop_seats SET outcome = 'missed' WHERE outcome IS NULL AND drop_at <= ?").run(
      now - DROP_GRACE_MS,
    );
    const waiting = db
      .prepare('SELECT user_id AS userId FROM drop_seats WHERE outcome IS NULL AND drop_at <= ? ORDER BY user_id')
      .all(now) as Array<{ userId: string }>;
    const profiles = loadProfiles(db);
    const index = rarityIndexFor(profiles.values());
    const pool = [];
    for (const { userId } of waiting) {
      const profile = profiles.get(userId);
      const problem = sitProblem(db, userId, now, now);
      if (profile && !problem && !needsAgreement(db, userId)) {
        pool.push(profile);
      } else {
        mark.run(problem === 'room' ? 'busy' : 'unmatched', userId);
        result.unpaired += 1;
      }
    }
    const meaning = byMeaning ? loadMeaning(db) : undefined;
    const metBefore = db.prepare(
      `SELECT 1 FROM tables t JOIN table_seats a ON a.table_id = t.id JOIN table_seats b ON b.table_id = t.id
        WHERE t.kind = 'drop' AND a.user_id = ? AND b.user_id = ?`,
    );
    const { pairs, unpaired } = pairDrop(pool, index, {
      allowed: (a, b) => !isPairBlocked(db, a, b),
      met: (a, b) => metBefore.get(a, b) !== undefined,
    }, meaning);
    const addTable = db.prepare(
      "INSERT INTO tables (id, prompt, created_at, expires_at, kind) VALUES (?, ?, ?, ?, 'drop')",
    );
    const addSeat = db.prepare(
      `INSERT INTO table_seats (table_id, user_id, country, overlap_json)
       VALUES (?, ?, (SELECT country FROM users WHERE id = ?), ?)`,
    );
    for (const { a, b } of pairs) {
      const tableId = randomUUID();
      addTable.run(tableId, DROP_PROMPT, now, now + DROP_TABLE_TTL_MS);
      addSeat.run(tableId, a.id, a.id, JSON.stringify(toOverlapView(computeOverlap(a, b, index, meaning))));
      addSeat.run(tableId, b.id, b.id, JSON.stringify(toOverlapView(computeOverlap(b, a, index, meaning))));
      giveUpSeat(db, a.id);
      giveUpSeat(db, b.id);
    }
    for (const profile of unpaired) {
      mark.run('unmatched', profile.id);
    }
    result.tables = pairs.length;
    result.unpaired += unpaired.length;
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

interface DropTableRow {
  id: string;
  expires_at: number;
}

const passed = (db: DatabaseSync, tableId: string, userId: string): boolean =>
  db.prepare("SELECT 1 FROM room_invites WHERE table_id = ? AND user_id = ? AND decision = 'no'").get(tableId, userId) !==
  undefined;

function questionOf(db: DatabaseSync, tableId: string, userId: string): { body: string; composeMs: number } | null {
  const row = db
    .prepare(
      `SELECT answer_body AS body, compose_ms AS composeMs FROM table_seats
        WHERE table_id = ? AND user_id = ? AND submitted_at IS NOT NULL AND answer_body IS NOT NULL`,
    )
    .get(tableId, userId) as { body: string; composeMs: number } | undefined;
  return row ?? null;
}

/** The member's latest drop table, until they pass, its room closes, or an hour after it ran out. */
function currentTable(db: DatabaseSync, userId: string, now: number): DropTableView | null {
  const row = db
    .prepare(
      `SELECT t.id, t.expires_at, s.overlap_json AS overlap, r.id AS roomId, r.closed_at AS closedAt, r.expires_at AS roomEnds
         FROM tables t JOIN table_seats s ON s.table_id = t.id LEFT JOIN rooms r ON r.table_id = t.id
        WHERE t.kind = 'drop' AND s.user_id = ? ORDER BY t.created_at DESC LIMIT 1`,
    )
    .get(userId) as
    | (DropTableRow & { overlap: string | null; roomId: string | null; closedAt: number | null; roomEnds: number | null })
    | undefined;
  const seats = row ? seatsFor(db, row.id, userId) : null;
  if (!row || !seats || row.overlap === null || passed(db, row.id, userId)) {
    return null;
  }
  if (row.roomId ? row.closedAt !== null || Number(row.roomEnds) <= now : Number(row.expires_at) + EXPIRED_VISIBLE_MS <= now) {
    return null;
  }
  return {
    ...(JSON.parse(row.overlap) as OverlapView),
    id: row.id,
    partnerCountry: seats.partner.country,
    expiresAt: Number(row.expires_at),
    expired: !row.roomId && Number(row.expires_at) <= now,
    // Never says whether the partner has asked.
    myQuestion: questionOf(db, row.id, userId)?.body ?? null,
    roomId: row.roomId,
  };
}

export function getDrop(
  db: DatabaseSync,
  userId: string,
  now: number,
  schedule: DropSchedule = DEFAULT_DROP_SCHEDULE,
  byMeaning = false,
): DropState {
  runDueDrops(db, now, byMeaning);
  const nextAt = nextDropAt(now, schedule);
  const seat = db.prepare('SELECT outcome FROM drop_seats WHERE user_id = ?').get(userId) as
    | { outcome: DropState['outcome'] }
    | undefined;
  const waiting = db.prepare('SELECT COUNT(*) AS n FROM drop_seats WHERE outcome IS NULL').get() as { n: number };
  return {
    now,
    nextDropAt: nextAt,
    seated: seat !== undefined && seat.outcome === null,
    outcome: seat?.outcome ?? null,
    waiting: Number(waiting.n),
    problem: sitProblem(db, userId, nextAt, now),
    table: currentTable(db, userId, now),
  };
}

type Found = { ok: true; table: DropTableRow; seats: { mine: SeatRow; partner: SeatRow } } | RoomError;

function findTable(db: DatabaseSync, tableId: string, userId: string): Found {
  const table = db.prepare("SELECT id, expires_at FROM tables WHERE id = ? AND kind = 'drop'").get(tableId) as unknown as
    | DropTableRow
    | undefined;
  const seats = table ? seatsFor(db, table.id, userId) : null;
  return table && seats ? { ok: true, table, seats } : { ok: false, status: 404, error: 'Table not found.' };
}

export function askQuestion(
  db: DatabaseSync,
  input: PostInput & { userId: string; tableId: string },
  now: number,
): { ok: true; roomId: string | null } | RoomError {
  const fail = (status: number, error: string): RoomError => ({ ok: false, status, error });
  if (containsContactDetails(input.text) || !checkSafety(input.text).ok) {
    return fail(400, 'Leave out links and contact details, and ask again.');
  }
  db.exec('BEGIN IMMEDIATE');
  let done = false;
  try {
    const found = findTable(db, input.tableId, input.userId);
    if (!found.ok) return found;
    const { table, seats } = found;
    if (now >= Number(table.expires_at)) return fail(409, 'The time to ask has passed.');
    if (!canUseRooms(db, input.userId)) return fail(403, 'You cannot join tables right now.');
    if (passed(db, table.id, input.userId)) return fail(409, 'You already left this table.');
    if (questionOf(db, table.id, input.userId)) return fail(409, 'You already asked your question.');

    db.prepare('UPDATE table_seats SET answer_body = ?, compose_ms = ?, submitted_at = ? WHERE id = ?').run(
      input.text,
      input.composeMs,
      now,
      seats.mine.id,
    );
    const theirs = questionOf(db, table.id, seats.partner.user_id);
    const roomId =
      theirs && !passed(db, table.id, seats.partner.user_id) ? openRoomBetween(db, table.id, seats, now) : null;
    if (roomId && theirs) {
      const open = db.prepare(
        'INSERT INTO room_messages (room_id, user_id, body, compose_ms, created_at) VALUES (?, ?, ?, ?, ?)',
      );
      open.run(roomId, seats.partner.user_id, theirs.body, theirs.composeMs, now);
      open.run(roomId, input.userId, input.text, input.composeMs, now);
    }
    db.exec('COMMIT');
    done = true;
    return { ok: true, roomId };
  } finally {
    if (!done) db.exec('ROLLBACK');
  }
}

/** Leaves the table for good, also after asking. The partner is never told. */
export function passTable(db: DatabaseSync, userId: string, tableId: string, now: number): { ok: true } | RoomError {
  const found = findTable(db, tableId, userId);
  if (!found.ok) return found;
  db.prepare(
    `INSERT INTO room_invites (table_id, user_id, decision, decided_at) VALUES (?, ?, 'no', ?)
     ON CONFLICT(table_id, user_id) DO UPDATE SET decision = 'no', decided_at = excluded.decided_at`,
  ).run(tableId, userId, now);
  return { ok: true };
}

export function reportDropPartner(
  db: DatabaseSync,
  userId: string,
  tableId: string,
  now: number,
): { ok: true } | RoomError {
  const found = findTable(db, tableId, userId);
  if (!found.ok) return found;
  db.prepare('INSERT OR IGNORE INTO reports (item_type, item_id, user_id, created_at) VALUES (?, ?, ?, ?)').run(
    TABLE_SEAT_REPORT_ITEM_TYPE,
    found.seats.partner.id,
    userId,
    now,
  );
  addPairBlock(db, userId, found.seats.partner.user_id, now);
  return passTable(db, userId, tableId, now);
}

/** Checks for a due drop every few seconds. A failed run is logged and tried again. With `decide`, it also matches by meaning. */
export function startDropSchedule(
  db: DatabaseSync,
  decide: Decide | null = null,
  intervalMs = DROP_CHECK_INTERVAL_MS,
): { stop: () => void } {
  let preparing = false;
  const prepare = (from: Decide): void => {
    if (preparing) return;
    preparing = true;
    prepareDrop(db, from, Date.now())
      .catch((error: unknown) => console.warn(`[drop] matching by words: ${error instanceof Error ? error.name : 'unknown'}`))
      .finally(() => {
        preparing = false;
      });
  };
  const run = (): void => {
    if (decide) prepare(decide);
    try {
      const { tables, unpaired } = runDueDrops(db, Date.now(), decide !== null);
      if (tables + unpaired > 0) {
        console.log(`[drop] tables=${tables} unpaired=${unpaired}`);
      }
    } catch (error) {
      console.error('[drop] failed:', error);
    }
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
