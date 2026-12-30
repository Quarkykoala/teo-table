/** A member's right to a copy of their data and to have it deleted (spec 008). */

import type { DatabaseSync } from 'node:sqlite';
import { exportLoveMap, forgetLoveMap } from './loveMap.ts';
import { ROOM_SEAT_REPORT_ITEM_TYPE, TABLE_SEAT_REPORT_ITEM_TYPE } from './tableSafety.ts';
import { decryptWaitlistEmail, scrubWaitlistEntriesOfUser } from './waitlist.ts';

type Row = Record<string, unknown>;

const iso = (value: unknown): string | null =>
  value === null || value === undefined ? null : new Date(Number(value)).toISOString();

/**
 * Everything stored about one member that is theirs. Leaves out other people's data: a partner's
 * answers or messages, who invited them, and anything that would reveal who reported or blocked them.
 */
export function exportAccount(
  db: DatabaseSync,
  userId: string,
  now: number,
  options: { encryptionKey?: string } = {},
): Record<string, unknown> | null {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Row | undefined;
  if (!user || user.deleted_at !== null) {
    return null;
  }
  const rows = (sql: string): Row[] => db.prepare(sql).all(userId) as Row[];
  const post = (row: Row): Row => ({
    text: row.text,
    anonymous: Number(row.anonymous) === 1,
    createdAt: iso(row.created_at),
    writingTimeMs: Number(row.compose_ms),
    keystrokes: Number(row.keystrokes),
    speakingTimeMs: Number(row.spoken_ms),
    spokenCharacters: Number(row.spoken_chars),
  });

  return {
    exportedAt: iso(now),
    note: 'Your own data. Other people\u2019s words and choices are left out.',
    account: {
      id: user.id,
      displayName: user.display_name,
      country: user.country,
      joinedAt: iso(user.created_at),
      confirmedAdultAt: iso(user.age_confirmed_at),
      termsVersion: user.terms_version,
      termsAcceptedAt: iso(user.terms_accepted_at),
    },
    prompts: rows('SELECT * FROM prompts WHERE user_id = ? ORDER BY id').map(post),
    answers: rows(
      `SELECT a.*, p.text AS prompt_text FROM answers a JOIN prompts p ON p.id = a.prompt_id
        WHERE a.user_id = ? ORDER BY a.id`,
    ).map((row) => ({ prompt: row.prompt_text, ...post(row) })),
    tables: rows(
      `SELECT t.kind, t.prompt, t.created_at, s.country, s.answer_body, s.compose_ms, s.submitted_at
         FROM table_seats s JOIN tables t ON t.id = s.table_id
        WHERE s.user_id = ? ORDER BY t.created_at`,
    ).map((row) => ({
      kind: row.kind === 'drop' ? 'nightly drop' : 'table for two',
      prompt: row.prompt,
      seatedAt: iso(row.created_at),
      myCountry: row.country,
      myAnswer: row.answer_body,
      writingTimeMs: Number(row.compose_ms),
      submittedAt: iso(row.submitted_at),
    })),
    identityMap: exportLoveMap(db, userId),
    roomChoices: rows('SELECT decision, decided_at FROM room_invites WHERE user_id = ? ORDER BY decided_at').map(
      (row) => ({ decision: row.decision, decidedAt: iso(row.decided_at) }),
    ),
    roomMessages: rows(
      'SELECT body, compose_ms, created_at FROM room_messages WHERE user_id = ? ORDER BY id',
    ).map((row) => ({ text: row.body, writingTimeMs: Number(row.compose_ms), sentAt: iso(row.created_at) })),
    passkeys: rows('SELECT label, created_at, last_used_at FROM credentials WHERE user_id = ? ORDER BY created_at').map(
      (row) => ({ label: row.label, createdAt: iso(row.created_at), lastUsedAt: iso(row.last_used_at) }),
    ),
    sessions: rows('SELECT created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at').map(
      (row) => ({ signedInAt: iso(row.created_at), expiresAt: iso(row.expires_at) }),
    ),
    invites: rows('SELECT code, created_at, used_at FROM invites WHERE inviter_id = ? ORDER BY created_at').map(
      (row) => ({ code: row.code, createdAt: iso(row.created_at), usedAt: iso(row.used_at) }),
    ),
    reportsYouMade: rows('SELECT item_type, created_at FROM reports WHERE user_id = ? ORDER BY id').map((row) => ({
      about: row.item_type,
      createdAt: iso(row.created_at),
    })),
    peopleYouBlocked: rows('SELECT created_at FROM pair_blocks WHERE blocker_id = ? ORDER BY created_at').map(
      (row) => ({ blockedAt: iso(row.created_at) }),
    ),
    waitlist: rows(
      `SELECT email_encrypted, note, created_at FROM waitlist_entries
        WHERE joined_user_id = ? AND email_encrypted <> ''`,
    ).map((row) => {
      let email: string | null = null;
      try {
        email = decryptWaitlistEmail(String(row.email_encrypted), options.encryptionKey);
      } catch {
        // Encrypted with a key this process does not have; still say that an entry exists.
      }
      return { email, note: row.note, requestedAt: iso(row.created_at) };
    }),
  };
}

/** True for a seat somebody reported, at the table or in its room. */
const SEAT_IS_REPORTED = `EXISTS (
  SELECT 1 FROM reports r
   WHERE r.item_type IN ('${TABLE_SEAT_REPORT_ITEM_TYPE}', '${ROOM_SEAT_REPORT_ITEM_TYPE}') AND r.item_id = s.id
)`;

/**
 * Deletes a member's data at once. An empty user row stays so invites, bans and reports about other
 * people still add up; text that someone reported stays until the retention sweep removes it.
 * Returns false when there is no such account, or it is already deleted.
 */
export function deleteAccount(db: DatabaseSync, userId: string, now: number): boolean {
  db.exec('BEGIN IMMEDIATE');
  try {
    const user = db.prepare('SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL').get(userId);
    if (!user) {
      db.exec('ROLLBACK');
      return false;
    }
    const run = (sql: string): void => {
      db.prepare(sql).run(userId);
    };

    // Wall: the same rule as deleting a single prompt, so the answers under it go too.
    const threads = new Set(
      (
        db.prepare('SELECT DISTINCT prompt_id AS id FROM answers WHERE user_id = ?').all(userId) as Array<{ id: number }>
      ).map((row) => Number(row.id)),
    );
    run(
      `DELETE FROM reports WHERE item_type = 'answer' AND item_id IN (
         SELECT a.id FROM answers a JOIN prompts p ON p.id = a.prompt_id WHERE p.user_id = ?)`,
    );
    run(`DELETE FROM reports WHERE item_type = 'answer' AND item_id IN (SELECT id FROM answers WHERE user_id = ?)`);
    run(`DELETE FROM reports WHERE item_type = 'prompt' AND item_id IN (SELECT id FROM prompts WHERE user_id = ?)`);
    run('DELETE FROM answers WHERE prompt_id IN (SELECT id FROM prompts WHERE user_id = ?)');
    run('DELETE FROM answers WHERE user_id = ?');
    run('DELETE FROM prompts WHERE user_id = ?');
    const refreshActivity = db.prepare(
      `UPDATE prompts SET last_activity_at = MAX(created_at, COALESCE(
         (SELECT MAX(a.created_at) FROM answers a
           WHERE a.prompt_id = prompts.id
             AND (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'answer' AND r.item_id = a.id) < 3),
         created_at))
       WHERE id = ?`,
    );
    for (const promptId of threads) {
      refreshActivity.run(promptId);
    }

    // Tables and rooms.
    db.prepare(
      `UPDATE rooms SET closed_at = ?, closed_by = ?, close_reason = 'left'
        WHERE closed_at IS NULL AND table_id IN (SELECT table_id FROM table_seats WHERE user_id = ?)`,
    ).run(now, userId, userId);
    run('DELETE FROM table_queue WHERE user_id = ?');
    run('DELETE FROM room_invites WHERE user_id = ?');
    db.prepare(
      `DELETE FROM room_messages
        WHERE user_id = ? AND room_id IN (
          SELECT r.id FROM rooms r JOIN table_seats s ON s.table_id = r.table_id
           WHERE s.user_id = ? AND NOT ${SEAT_IS_REPORTED})`,
    ).run(userId, userId);
    run(
      `UPDATE table_seats AS s SET answer_body = NULL, compose_ms = 0
        WHERE s.user_id = ? AND NOT ${SEAT_IS_REPORTED}`,
    );
    // Both sides of a drop table hold this person's quotes.
    run(
      `UPDATE table_seats SET overlap_json = NULL
        WHERE table_id IN (SELECT table_id FROM table_seats WHERE user_id = ?)
          AND NOT EXISTS (SELECT 1 FROM table_seats s WHERE s.table_id = table_seats.table_id AND ${SEAT_IS_REPORTED})`,
    );
    forgetLoveMap(db, userId);
    db.prepare('DELETE FROM pair_blocks WHERE blocker_id = ? OR blocked_id = ?').run(userId, userId);

    // Invites that would still let someone in under this person's name.
    run('DELETE FROM invites WHERE inviter_id = ? AND used_by IS NULL');
    db.prepare('UPDATE group_invites SET revoked_at = ? WHERE inviter_id = ? AND revoked_at IS NULL').run(now, userId);
    scrubWaitlistEntriesOfUser(db, userId, now);

    // Sign-in, then the profile itself.
    run('DELETE FROM sessions WHERE user_id = ?');
    run('DELETE FROM credentials WHERE user_id = ?');
    run('DELETE FROM recovery_codes WHERE user_id = ?');
    db.prepare(
      `UPDATE users SET display_name = NULL, country = NULL, invite_quota = 0, age_confirmed_at = NULL,
              terms_version = NULL, terms_accepted_at = NULL, deleted_at = ?
        WHERE id = ?`,
    ).run(now, userId);
    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
