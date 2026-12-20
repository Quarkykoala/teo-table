/**
 * Safety rules shared by tables (spec 006) and rooms (spec 007): seat reports,
 * the report block threshold, and pair blocks.
 */

import type { DatabaseSync } from 'node:sqlite';

export const TABLE_REPORT_BLOCK_THRESHOLD = 3;
/** A report made at the table; item_id is the reported person's table_seats.id. */
export const TABLE_SEAT_REPORT_ITEM_TYPE = 'table_seat';
/** A report made in a room; item_id is the reported person's table_seats.id for that room's table. */
export const ROOM_SEAT_REPORT_ITEM_TYPE = 'room_seat';

/** Distinct people who reported this user at tables or in rooms. */
export function tableReportDistinctCount(db: DatabaseSync, userId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT r.user_id) AS count
         FROM reports r
         JOIN table_seats s ON s.id = r.item_id
        WHERE r.item_type IN (?, ?)
          AND s.user_id = ?`,
    )
    .get(TABLE_SEAT_REPORT_ITEM_TYPE, ROOM_SEAT_REPORT_ITEM_TYPE, userId) as unknown as
    | { count: number }
    | undefined;
  return Number(row?.count ?? 0);
}

export function isTableBlocked(db: DatabaseSync, userId: string): boolean {
  return tableReportDistinctCount(db, userId) >= TABLE_REPORT_BLOCK_THRESHOLD;
}

/** True when the reporter reported this seat, at the table or in its room. */
export function hasReportedSeat(db: DatabaseSync, reporterId: string, seatId: number): boolean {
  return (
    db
      .prepare(
        `SELECT 1 AS found FROM reports
          WHERE item_type IN (?, ?) AND item_id = ? AND user_id = ?`,
      )
      .get(TABLE_SEAT_REPORT_ITEM_TYPE, ROOM_SEAT_REPORT_ITEM_TYPE, seatId, reporterId) !== undefined
  );
}

/** True when either person has blocked the other. */
export function isPairBlocked(db: DatabaseSync, a: string, b: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 AS found FROM pair_blocks
          WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`,
      )
      .get(a, b, b, a) !== undefined
  );
}

export function addPairBlock(db: DatabaseSync, blockerId: string, blockedId: string, now: number): void {
  db.prepare(
    'INSERT OR IGNORE INTO pair_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)',
  ).run(blockerId, blockedId, now);
}
