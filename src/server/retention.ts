/** Deletes data once its time is up, as /privacy promises (spec 008). Runs hourly from server.ts. */

import type { DatabaseSync } from 'node:sqlite';
import { roomHousekeeping } from './rooms.ts';
import { ROOM_SEAT_REPORT_ITEM_TYPE, TABLE_SEAT_REPORT_ITEM_TYPE } from './tableSafety.ts';
import { scrubOldWaitlistEntries } from './waitlist.ts';

const DAY_MS = 24 * 60 * 60_000;
export const TABLE_RETENTION_MS = 30 * DAY_MS;
export const REPORTED_CONTENT_RETENTION_MS = 180 * DAY_MS;
export const RETENTION_INTERVAL_MS = 60 * 60_000;

/** The last time anyone at table `t` was reported, or NULL. */
const LAST_REPORT = `(
  SELECT MAX(r.created_at) FROM reports r JOIN table_seats s ON s.id = r.item_id
   WHERE r.item_type IN ('${TABLE_SEAT_REPORT_ITEM_TYPE}', '${ROOM_SEAT_REPORT_ITEM_TYPE}') AND s.table_id = t.id
)`;

export function runRetention(db: DatabaseSync, now: number): void {
  roomHousekeeping(db, now);

  db.exec('BEGIN IMMEDIATE');
  try {
    const idsOf = (sql: string, cutoff: number): string[] =>
      (db.prepare(sql).all(cutoff) as Array<{ id: string }>).map((row) => row.id);

    const unreported = idsOf(
      `SELECT t.id FROM tables t WHERE t.created_at <= ? AND ${LAST_REPORT} IS NULL`,
      now - TABLE_RETENTION_MS,
    );
    for (const id of unreported) {
      db.prepare('DELETE FROM room_messages WHERE room_id IN (SELECT id FROM rooms WHERE table_id = ?)').run(id);
      db.prepare('DELETE FROM rooms WHERE table_id = ?').run(id);
      db.prepare('DELETE FROM room_invites WHERE table_id = ?').run(id);
      db.prepare('DELETE FROM table_seats WHERE table_id = ?').run(id);
      db.prepare('DELETE FROM tables WHERE id = ?').run(id);
    }

    // The empty seat stays: the three-reports rule counts reports through it.
    const reported = idsOf(`SELECT t.id FROM tables t WHERE ${LAST_REPORT} <= ?`, now - REPORTED_CONTENT_RETENTION_MS);
    for (const id of reported) {
      db.prepare('DELETE FROM room_messages WHERE room_id IN (SELECT id FROM rooms WHERE table_id = ?)').run(id);
      db.prepare(
        `UPDATE table_seats SET answer_body = NULL, compose_ms = 0, overlap_json = NULL
          WHERE table_id = ? AND (answer_body IS NOT NULL OR overlap_json IS NOT NULL)`,
      ).run(id);
    }

    db.prepare('DELETE FROM drop_seats WHERE drop_at <= ?').run(now - DAY_MS);
    scrubOldWaitlistEntries(db, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Runs now and then hourly. A failed run is logged and tried again next time. */
export function startRetentionSchedule(
  db: DatabaseSync,
  options: { intervalMs?: number; now?: () => number } = {},
): { stop: () => void } {
  const now = options.now ?? Date.now;
  const run = (): void => {
    try {
      runRetention(db, now());
    } catch (error) {
      console.error('[retention] failed:', error);
    }
  };
  run();
  const timer = setInterval(run, options.intervalMs ?? RETENTION_INTERVAL_MS);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
