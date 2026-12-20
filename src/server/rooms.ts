/**
 * Rooms after a table (spec 007). After a reveal each person chooses, privately,
 * whether to open a room. It opens only when both say yes inside the window.
 * Either person can leave at any time, which closes it for both.
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { PostInput } from '../types.ts';
import { tableMeter } from './tableMeter.ts';
import {
  addPairBlock,
  hasReportedSeat,
  isPairBlocked,
  isTableBlocked,
  ROOM_SEAT_REPORT_ITEM_TYPE,
} from './tableSafety.ts';

export const ROOM_INVITE_TTL_MS = 10 * 60_000;
/** A room is only suggested when the final compatibility meter reaches this (it moves in steps of 10). */
export const ROOM_MIN_COMPATIBILITY = 80;
export const ROOM_TTL_MS = 24 * 60 * 60_000;
export const ROOM_CLOSED_VISIBLE_MS = 30 * 60_000;
export const ROOM_MESSAGE_RETENTION_MS = 7 * 24 * 60 * 60_000;
export const ROOM_MESSAGE_INTERVAL_MS = 3_000;
export const ROOM_MESSAGES_PER_HOUR = 60;
export const ROOM_MESSAGE_PAGE = 200;

export type RoomInviteState =
  | { state: 'open'; expiresAt: number }
  | { state: 'waiting'; expiresAt: number }
  | { state: 'declined' }
  | { state: 'lapsed' }
  | { state: 'opened'; roomId: string };

export type RoomClosedReason = 'left' | 'partner_left' | 'expired' | 'reported';

export interface RoomMessageView {
  id: number;
  mine: boolean;
  body: string;
  createdAt: number;
}

export interface RoomView {
  id: string;
  prompt: string;
  partnerCountry: string;
  openedAt: number;
  expiresAt: number;
  closed: null | { reason: RoomClosedReason };
  messages: RoomMessageView[];
}

export type RoomError = { ok: false; status: number; error: string };

export type CurrentRoomResult =
  | { status: 'none' }
  | { status: 'open'; room: RoomView }
  | { status: 'closed'; room: RoomView };

interface SeatRow {
  id: number;
  user_id: string;
  country: string;
}

interface RoomRow {
  id: string;
  table_id: string;
  opened_at: number;
  expires_at: number;
  closed_at: number | null;
  closed_by: string | null;
  close_reason: 'left' | 'reported' | 'expired' | null;
}

const ROOM_COLUMNS = 'r.id, r.table_id, r.opened_at, r.expires_at, r.closed_at, r.closed_by, r.close_reason';

function seatsFor(db: DatabaseSync, tableId: string, userId: string): { mine: SeatRow; partner: SeatRow } | null {
  const seats = db
    .prepare('SELECT id, user_id, country FROM table_seats WHERE table_id = ? ORDER BY id ASC')
    .all(tableId) as unknown as SeatRow[];
  const mine = seats.find((seat) => seat.user_id === userId);
  const partner = seats.find((seat) => seat.user_id !== userId);
  return mine && partner ? { mine, partner } : null;
}

function isBanned(db: DatabaseSync, userId: string): boolean {
  const row = db.prepare('SELECT banned_at AS bannedAt FROM users WHERE id = ?').get(userId) as unknown as
    | { bannedAt: number | null }
    | undefined;
  return !row || row.bannedAt !== null;
}

function canUseRooms(db: DatabaseSync, userId: string): boolean {
  return !isBanned(db, userId) && !isTableBlocked(db, userId);
}

function hasOpenRoom(db: DatabaseSync, userId: string, now: number): boolean {
  return (
    db
      .prepare(
        `SELECT 1 AS found FROM rooms r
           JOIN table_seats s ON s.table_id = r.table_id
          WHERE s.user_id = ? AND r.closed_at IS NULL AND r.expires_at > ?`,
      )
      .get(userId, now) !== undefined
  );
}

function decisionOf(db: DatabaseSync, tableId: string, userId: string): 'yes' | 'no' | null {
  const row = db
    .prepare('SELECT decision FROM room_invites WHERE table_id = ? AND user_id = ?')
    .get(tableId, userId) as unknown as { decision: 'yes' | 'no' } | undefined;
  return row?.decision ?? null;
}

function roomIdForTable(db: DatabaseSync, tableId: string): string | null {
  const row = db.prepare('SELECT id FROM rooms WHERE table_id = ?').get(tableId) as unknown as
    | { id: string }
    | undefined;
  return row?.id ?? null;
}

/** The final compatibility meter of a revealed table, from both submitted answers. */
function finalMeter(db: DatabaseSync, tableId: string): number | null {
  const answers = db
    .prepare('SELECT answer_body AS body FROM table_seats WHERE table_id = ? ORDER BY id ASC')
    .all(tableId) as unknown as Array<{ body: string | null }>;
  const [a, b] = answers;
  if (!a?.body || !b?.body) {
    return null;
  }
  return tableMeter(a.body, b.body);
}

/** True when this table's two answers are compatible enough to suggest a room. */
export function compatibleEnoughForRoom(db: DatabaseSync, tableId: string): boolean {
  const meter = finalMeter(db, tableId);
  return meter !== null && meter >= ROOM_MIN_COMPATIBILITY;
}

/**
 * What the viewer sees about a room for this table. Never reveals the partner's
 * decision: a partner's "no" and a partner who never answered look the same.
 * Null when rooms are not offered to this viewer: not revealed, below 80% compatibility,
 * they reported, or they are blocked.
 */
export function roomInviteFor(
  db: DatabaseSync,
  table: { id: string; revealed_at: number | null },
  partnerSeatId: number,
  userId: string,
  now: number,
): RoomInviteState | null {
  if (table.revealed_at === null) {
    return null;
  }
  const roomId = roomIdForTable(db, table.id);
  if (roomId) {
    return { state: 'opened', roomId };
  }
  if (!compatibleEnoughForRoom(db, table.id)) {
    return null;
  }
  if (hasReportedSeat(db, userId, partnerSeatId) || !canUseRooms(db, userId)) {
    return null;
  }
  const decision = decisionOf(db, table.id, userId);
  if (decision === 'no') {
    return { state: 'declined' };
  }
  const expiresAt = Number(table.revealed_at) + ROOM_INVITE_TTL_MS;
  if (now >= expiresAt) {
    return { state: 'lapsed' };
  }
  return decision === 'yes' ? { state: 'waiting', expiresAt } : { state: 'open', expiresAt };
}

export type DecideRoomResult = { ok: true; invite: RoomInviteState } | RoomError;

export function decideRoom(
  db: DatabaseSync,
  input: { userId: string; tableId: string; decision: unknown },
  now: number,
): DecideRoomResult {
  const decision = input.decision;
  if (decision !== 'yes' && decision !== 'no') {
    return { ok: false, status: 400, error: 'decision must be "yes" or "no".' };
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const table = db
      .prepare('SELECT id, revealed_at FROM tables WHERE id = ?')
      .get(input.tableId) as unknown as { id: string; revealed_at: number | null } | undefined;
    const seats = table ? seatsFor(db, table.id, input.userId) : null;
    if (!table || !seats) {
      db.exec('ROLLBACK');
      return { ok: false, status: 404, error: 'Table not found.' };
    }
    if (table.revealed_at === null) {
      db.exec('ROLLBACK');
      return { ok: false, status: 409, error: 'This table has not been revealed yet.' };
    }
    const invite = roomInviteFor(db, table, seats.partner.id, input.userId, now);
    const finish = (state: RoomInviteState): DecideRoomResult => {
      db.exec('COMMIT');
      return { ok: true, invite: state };
    };
    if (!invite) {
      db.exec('ROLLBACK');
      return { ok: false, status: 403, error: 'A room is not available for this table.' };
    }
    switch (invite.state) {
      case 'opened':
        return finish(invite);
      case 'lapsed':
        db.exec('ROLLBACK');
        return { ok: false, status: 409, error: 'The time to open a room has passed.' };
      case 'declined':
        if (decision === 'no') {
          return finish(invite);
        }
        db.exec('ROLLBACK');
        return { ok: false, status: 409, error: 'You chose not to open a room for this table.' };
      case 'waiting':
        if (decision === 'yes') {
          return finish(invite);
        }
        db.prepare(
          "UPDATE room_invites SET decision = 'no', decided_at = ? WHERE table_id = ? AND user_id = ?",
        ).run(now, table.id, input.userId);
        return finish({ state: 'declined' });
      case 'open': {
        db.prepare(
          'INSERT INTO room_invites (table_id, user_id, decision, decided_at) VALUES (?, ?, ?, ?)',
        ).run(table.id, input.userId, decision, now);
        if (decision === 'no') {
          return finish({ state: 'declined' });
        }
        const partnerId = seats.partner.user_id;
        const canOpen =
          decisionOf(db, table.id, partnerId) === 'yes' &&
          canUseRooms(db, partnerId) &&
          !hasReportedSeat(db, partnerId, seats.mine.id) &&
          !isPairBlocked(db, input.userId, partnerId) &&
          !hasOpenRoom(db, input.userId, now) &&
          !hasOpenRoom(db, partnerId, now);
        if (!canOpen) {
          return finish({ state: 'waiting', expiresAt: invite.expiresAt });
        }
        const roomId = randomUUID();
        db.prepare(
          'INSERT INTO rooms (id, table_id, opened_at, expires_at) VALUES (?, ?, ?, ?)',
        ).run(roomId, table.id, now, now + ROOM_TTL_MS);
        return finish({ state: 'opened', roomId });
      }
    }
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Closes rooms whose 24 hours are up, and deletes messages of rooms closed over 7 days ago unless reported. */
export function roomHousekeeping(db: DatabaseSync, now: number): void {
  db.prepare(
    `UPDATE rooms SET closed_at = expires_at, close_reason = 'expired'
      WHERE closed_at IS NULL AND expires_at <= ?`,
  ).run(now);
  db.prepare(
    `DELETE FROM room_messages
      WHERE room_id IN (
        SELECT r.id FROM rooms r
         WHERE r.closed_at IS NOT NULL
           AND r.closed_at <= ?
           AND NOT EXISTS (
             SELECT 1 FROM reports rep
               JOIN table_seats s ON s.id = rep.item_id
              WHERE rep.item_type = ? AND s.table_id = r.table_id
           )
      )`,
  ).run(now - ROOM_MESSAGE_RETENTION_MS, ROOM_SEAT_REPORT_ITEM_TYPE);
}

function selectRoom(db: DatabaseSync, roomId: string): RoomRow | null {
  const row = db.prepare(`SELECT ${ROOM_COLUMNS} FROM rooms r WHERE r.id = ?`).get(roomId) as unknown as
    | RoomRow
    | undefined;
  return row ?? null;
}

function isOpen(room: RoomRow, now: number): boolean {
  return room.closed_at === null && now < Number(room.expires_at);
}

function closedReason(room: RoomRow, userId: string, now: number): RoomClosedReason | null {
  if (room.closed_at === null) {
    return now >= Number(room.expires_at) ? 'expired' : null;
  }
  if (room.close_reason === 'expired' || room.closed_by === null) {
    return 'expired';
  }
  if (room.closed_by !== userId) {
    // Never tell someone they were reported; to them the partner simply left.
    return 'partner_left';
  }
  return room.close_reason === 'reported' ? 'reported' : 'left';
}

function listMessages(db: DatabaseSync, roomId: string, userId: string, after: number | null): RoomMessageView[] {
  type Row = { id: number; user_id: string; body: string; created_at: number };
  const rows =
    after !== null
      ? (db
          .prepare(
            `SELECT id, user_id, body, created_at FROM room_messages
              WHERE room_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          )
          .all(roomId, after, ROOM_MESSAGE_PAGE) as unknown as Row[])
      : (db
          .prepare(
            `SELECT id, user_id, body, created_at FROM room_messages
              WHERE room_id = ? ORDER BY id DESC LIMIT ?`,
          )
          .all(roomId, ROOM_MESSAGE_PAGE) as unknown as Row[]).reverse();
  return rows.map((row) => ({
    id: Number(row.id),
    mine: row.user_id === userId,
    body: row.body,
    createdAt: Number(row.created_at),
  }));
}

function buildRoomView(
  db: DatabaseSync,
  room: RoomRow,
  userId: string,
  now: number,
  after: number | null,
): RoomView | null {
  const seats = seatsFor(db, room.table_id, userId);
  const table = db.prepare('SELECT prompt FROM tables WHERE id = ?').get(room.table_id) as unknown as
    | { prompt: string }
    | undefined;
  if (!seats || !table) {
    return null;
  }
  const reason = closedReason(room, userId, now);
  return {
    id: room.id,
    prompt: table.prompt,
    partnerCountry: seats.partner.country,
    openedAt: Number(room.opened_at),
    expiresAt: Number(room.expires_at),
    closed: reason ? { reason } : null,
    // Once a room closes the conversation is over for both; nothing is shown again.
    messages: reason ? [] : listMessages(db, room.id, userId, after),
  };
}

export function parseAfter(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) {
    return null;
  }
  return Number(raw);
}

export function getCurrentRoom(
  db: DatabaseSync,
  userId: string,
  now: number,
  after: number | null = null,
): CurrentRoomResult {
  roomHousekeeping(db, now);
  const open = db
    .prepare(
      `SELECT ${ROOM_COLUMNS} FROM rooms r
         JOIN table_seats s ON s.table_id = r.table_id
        WHERE s.user_id = ? AND r.closed_at IS NULL AND r.expires_at > ?
        ORDER BY r.opened_at DESC LIMIT 1`,
    )
    .get(userId, now) as unknown as RoomRow | undefined;
  if (open) {
    const view = buildRoomView(db, open, userId, now, after);
    if (view) {
      return { status: 'open', room: view };
    }
  }
  const recent = db
    .prepare(
      `SELECT ${ROOM_COLUMNS} FROM rooms r
         JOIN table_seats s ON s.table_id = r.table_id
        WHERE s.user_id = ? AND r.closed_at IS NOT NULL AND r.closed_at >= ?
        ORDER BY r.closed_at DESC LIMIT 1`,
    )
    .get(userId, now - ROOM_CLOSED_VISIBLE_MS) as unknown as RoomRow | undefined;
  if (recent) {
    const view = buildRoomView(db, recent, userId, now, after);
    if (view) {
      return { status: 'closed', room: view };
    }
  }
  return { status: 'none' };
}

const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+/i;
const DOMAIN_PATTERN =
  /\b[a-z0-9][a-z0-9-]*\.(?:com|net|org|io|app|dev|ly|gg|xyz|info|biz|link|site|online|ai|tv|live|page)\b/i;
const EMAIL_PATTERN = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const HANDLE_PATTERN = /(?:^|[^a-z0-9_])@[a-z0-9_.]{2,}/i;
const PHONE_PATTERN = /\+?\d(?:[\s\-().]*\d){7,}/g;
const YEAR_RANGE_PATTERN = /^\d{4}\s*[-–]\s*\d{4}$/;

/** Plain pattern checks for contact details: links, emails, phone numbers and @handles. */
export function containsContactDetails(text: string): boolean {
  if (URL_PATTERN.test(text) || EMAIL_PATTERN.test(text) || HANDLE_PATTERN.test(text) || DOMAIN_PATTERN.test(text)) {
    return true;
  }
  for (const match of text.matchAll(PHONE_PATTERN)) {
    if (!YEAR_RANGE_PATTERN.test(match[0].trim())) {
      return true;
    }
  }
  return false;
}

export type PostRoomMessageResult = { ok: true; message: RoomMessageView } | RoomError;

export function postRoomMessage(
  db: DatabaseSync,
  input: PostInput & { userId: string; roomId: string },
  now: number,
): PostRoomMessageResult {
  const room = selectRoom(db, input.roomId);
  const seats = room ? seatsFor(db, room.table_id, input.userId) : null;
  if (!room || !seats) {
    return { ok: false, status: 404, error: 'Room not found.' };
  }
  if (!isOpen(room, now)) {
    return { ok: false, status: 409, error: 'This room has closed.' };
  }
  if (containsContactDetails(input.text)) {
    return { ok: false, status: 400, error: "Sharing contact details isn't allowed in rooms yet." };
  }
  const last = db
    .prepare('SELECT MAX(created_at) AS at FROM room_messages WHERE room_id = ? AND user_id = ?')
    .get(room.id, input.userId) as unknown as { at: number | null } | undefined;
  if (last?.at != null && now - Number(last.at) < ROOM_MESSAGE_INTERVAL_MS) {
    return { ok: false, status: 429, error: 'Slow down a little before sending another message.' };
  }
  const hourly = db
    .prepare('SELECT COUNT(*) AS n FROM room_messages WHERE user_id = ? AND created_at > ?')
    .get(input.userId, now - 60 * 60_000) as unknown as { n: number };
  if (Number(hourly.n) >= ROOM_MESSAGES_PER_HOUR) {
    return { ok: false, status: 429, error: 'You have sent a lot of messages this hour. Try again later.' };
  }
  const result = db
    .prepare(
      'INSERT INTO room_messages (room_id, user_id, body, compose_ms, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(room.id, input.userId, input.text, input.composeMs, now);
  return {
    ok: true,
    message: { id: Number(result.lastInsertRowid), mine: true, body: input.text, createdAt: now },
  };
}

function closeRoom(db: DatabaseSync, room: RoomRow, userId: string, reason: 'left' | 'reported', now: number): void {
  db.prepare(
    `UPDATE rooms SET closed_at = ?, closed_by = ?, close_reason = ?
      WHERE id = ? AND closed_at IS NULL`,
  ).run(now, userId, reason, room.id);
}

export type LeaveRoomResult = { ok: true; left: true } | RoomError;

export function leaveRoom(
  db: DatabaseSync,
  input: { userId: string; roomId: string; block: unknown },
  now: number,
): LeaveRoomResult {
  const room = selectRoom(db, input.roomId);
  const seats = room ? seatsFor(db, room.table_id, input.userId) : null;
  if (!room || !seats) {
    return { ok: false, status: 404, error: 'Room not found.' };
  }
  if (isOpen(room, now)) {
    closeRoom(db, room, input.userId, 'left', now);
  }
  if (input.block === true) {
    addPairBlock(db, input.userId, seats.partner.user_id, now);
  }
  return { ok: true, left: true };
}

export type ReportRoomResult = { ok: true; reported: true } | RoomError;

export function reportRoomPartner(
  db: DatabaseSync,
  input: { userId: string; roomId: string },
  now: number,
): ReportRoomResult {
  const room = selectRoom(db, input.roomId);
  const seats = room ? seatsFor(db, room.table_id, input.userId) : null;
  if (!room || !seats) {
    return { ok: false, status: 404, error: 'Room not found.' };
  }
  db.prepare(
    'INSERT OR IGNORE INTO reports (item_type, item_id, user_id, created_at) VALUES (?, ?, ?, ?)',
  ).run(ROOM_SEAT_REPORT_ITEM_TYPE, Number(seats.partner.id), input.userId, now);
  if (isOpen(room, now)) {
    closeRoom(db, room, input.userId, 'reported', now);
  }
  addPairBlock(db, input.userId, seats.partner.user_id, now);
  return { ok: true, reported: true };
}
