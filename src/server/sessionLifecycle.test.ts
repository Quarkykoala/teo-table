import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createSession, SESSION_TTL_MS, startSessionPurgeSchedule, userForSession } from './accounts.ts';
import { createDatabase, migrate } from './db.ts';
import { ensureUser } from './users.ts';

function sessionCount(db: DatabaseSync): number {
  return Number((db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number }).count);
}

describe('sessions index and cleanup lifecycle', () => {
  test('migrate(db) creates idx_sessions_expires and purgeExpiredSessions uses it', () => {
    const db = new DatabaseSync(':memory:');
    try {
      // Simulate an older database with sessions table but without idx_sessions_expires
      db.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          display_name TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id)
        );
        CREATE INDEX idx_sessions_user ON sessions(user_id);
      `);

      migrate(db);

      const indexes = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sessions'")
        .all() as Array<{ name: string }>;
      assert.ok(
        indexes.some((index) => index.name === 'idx_sessions_expires'),
        'expected idx_sessions_expires to be created by migrate(db)',
      );

      const plan = db
        .prepare('EXPLAIN QUERY PLAN DELETE FROM sessions WHERE expires_at <= ?')
        .all(Date.now()) as Array<{ detail: string }>;
      assert.ok(
        plan.some((step) => /USING (?:COVERING )?INDEX idx_sessions_expires\b/.test(step.detail)),
        `expected query plan to use idx_sessions_expires, got: ${JSON.stringify(plan)}`,
      );
    } finally {
      db.close();
    }
  });

  test('startup and periodic cleanup purge expired sessions while keeping valid ones, and stop() clears timer before close', async () => {
    const db = createDatabase(':memory:');
    let now = 1_000_000;

    ensureUser(db, 'user-1', now);
    // Create one already-expired session and two valid sessions with different expiry times
    const expiredToken = createSession(db, 'user-1', now - SESSION_TTL_MS - 1_000);
    const soonExpiringToken = createSession(db, 'user-1', now);
    const longLivedToken = createSession(db, 'user-1', now + 60_000);
    assert.equal(sessionCount(db), 3);

    const schedule = startSessionPurgeSchedule(db, { intervalMs: 25, now: () => now });
    try {
      // Startup purge runs immediately and removes only the expired session
      assert.equal(sessionCount(db), 2);
      assert.equal(userForSession(db, expiredToken, now), null);
      assert.equal(userForSession(db, soonExpiringToken, now), 'user-1');
      assert.equal(userForSession(db, longLivedToken, now), 'user-1');

      // Advance clock so soonExpiringToken expires while longLivedToken remains valid
      now += SESSION_TTL_MS + 1_000;
      await delay(80);

      assert.equal(sessionCount(db), 1);
      assert.equal(userForSession(db, soonExpiringToken, now), null);
      assert.equal(userForSession(db, longLivedToken, now), 'user-1');
    } finally {
      // Stop the timer before closing SQLite; waiting past another interval must not throw
      schedule.stop();
      db.close();
    }

    await delay(60);
  });
});
