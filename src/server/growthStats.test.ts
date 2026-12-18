import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import { createDatabase, seedIfEmpty } from './db.ts';
import { growthStats } from './growthStats.ts';
import { SEED_AUTHOR_ID } from './seed.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function withDb(run: (db: DatabaseSync) => void): void {
  const db = createDatabase(':memory:');
  try {
    run(db);
  } finally {
    db.close();
  }
}

interface UserOptions {
  displayName?: string | null;
  createdAt?: number;
  invitedBy?: string | null;
  bannedAt?: number | null;
}

function addUser(db: DatabaseSync, id: string, options: UserOptions = {}): void {
  db.prepare(
    'INSERT INTO users (id, display_name, created_at, invited_by, banned_at) VALUES (?, ?, ?, ?, ?)',
  ).run(
    id,
    options.displayName === undefined ? id : options.displayName,
    options.createdAt ?? 0,
    options.invitedBy ?? null,
    options.bannedAt ?? null,
  );
}

function addPrompt(db: DatabaseSync, userId: string, createdAt: number, text = 'A prompt?'): number {
  const result = db
    .prepare('INSERT INTO prompts (user_id, text, created_at, last_activity_at) VALUES (?, ?, ?, ?)')
    .run(userId, text, createdAt, createdAt);
  return Number(result.lastInsertRowid);
}

function addAnswer(
  db: DatabaseSync,
  promptId: number,
  userId: string,
  createdAt: number,
  text = 'An answer.',
): number {
  const result = db
    .prepare('INSERT INTO answers (prompt_id, user_id, text, created_at) VALUES (?, ?, ?, ?)')
    .run(promptId, userId, text, createdAt);
  return Number(result.lastInsertRowid);
}

function addInvite(
  db: DatabaseSync,
  code: string,
  inviterId: string | null,
  createdAt: number,
  options: { usedBy?: string | null; usedAt?: number | null } = {},
): void {
  db.prepare(
    'INSERT INTO invites (code, inviter_id, created_at, used_by, used_at) VALUES (?, ?, ?, ?, ?)',
  ).run(code, inviterId, createdAt, options.usedBy ?? null, options.usedAt ?? null);
}

describe('growthStats', () => {
  test('empty database returns zeros and a null median with and without a window', () => {
    withDb((db) => {
      for (const opts of [{}, { now: 10 * DAY_MS, sinceDays: 7 }]) {
        const stats = growthStats(db, opts);
        assert.equal(stats.members, 0);
        assert.equal(stats.membersActive, 0);
        assert.equal(stats.invitesIssued, 0);
        assert.equal(stats.invitesUsed, 0);
        assert.equal(stats.inviteUseRate, 0);
        assert.equal(stats.invitedMembers, 0);
        assert.equal(stats.invitedActivated, 0);
        assert.equal(stats.activationRate, 0);
        assert.equal(stats.viralCoefficient, 0);
        assert.deepEqual(stats.topInviters, []);
        assert.equal(stats.prompts, 0);
        assert.equal(stats.answers, 0);
        assert.equal(stats.answersPerPrompt, 0);
        assert.equal(stats.unansweredPromptShare, 0);
        assert.equal(stats.medianMinutesToFirstAnswer, null);
      }
    });
  });

  test('seed author is excluded everywhere', () => {
    withDb((db) => {
      const now = 1_700_000_000_000;
      seedIfEmpty(db, now);
      addInvite(db, 'SEEDINV', SEED_AUTHOR_ID, now);

      const empty = growthStats(db);
      assert.equal(empty.members, 0);
      assert.equal(empty.membersActive, 0);
      assert.equal(empty.invitesIssued, 0);
      assert.equal(empty.prompts, 0);
      assert.equal(empty.answers, 0);
      assert.equal(empty.unansweredPromptShare, 0);
      assert.equal(empty.medianMinutesToFirstAnswer, null);

      addUser(db, 'ada', { displayName: 'Ada', createdAt: now });
      const promptId = addPrompt(db, 'ada', now);
      addAnswer(db, promptId, SEED_AUTHOR_ID, now + MINUTE_MS);

      const stats = growthStats(db);
      assert.equal(stats.members, 1);
      assert.equal(stats.membersActive, 1);
      assert.equal(stats.prompts, 1);
      assert.equal(stats.answers, 0);
      assert.equal(stats.unansweredPromptShare, 1);
      assert.equal(stats.medianMinutesToFirstAnswer, null);
      assert.equal(stats.invitesIssued, 0);
    });
  });

  test('banned users are excluded as authors, invitees and inviters', () => {
    withDb((db) => {
      const base = 1_700_000_000_000;
      addUser(db, 'ada', { displayName: 'Ada', createdAt: base });
      addUser(db, 'newbie', { displayName: 'Newbie', createdAt: base });
      addUser(db, 'troll', { displayName: 'Troll', createdAt: base, invitedBy: 'ada', bannedAt: base + 1 });

      const adaPrompt = addPrompt(db, 'ada', base);
      addPrompt(db, 'troll', base + 1);
      addAnswer(db, adaPrompt, 'troll', base + 2);
      addInvite(db, 'ROOT1', null, base, { usedBy: 'newbie', usedAt: base + 10 });
      addInvite(db, 'ROOT2', null, base, { usedBy: 'troll', usedAt: base + 11 });
      addInvite(db, 'TROLLINV', 'troll', base);

      const stats = growthStats(db);
      assert.equal(stats.members, 2);
      assert.equal(stats.membersActive, 1);
      assert.equal(stats.prompts, 1);
      assert.equal(stats.answers, 0);
      assert.equal(stats.unansweredPromptShare, 1);
      assert.equal(stats.invitesIssued, 2);
      assert.equal(stats.invitesUsed, 1);
      assert.equal(stats.inviteUseRate, 0.5);
      assert.equal(stats.invitedMembers, 0);
      assert.equal(stats.invitedActivated, 0);
      assert.deepEqual(stats.topInviters, []);
    });
  });

  test('computes activation rate and viral coefficient for invited members', () => {
    withDb((db) => {
      const base = 1_700_000_000_000;
      addUser(db, 'ada', { displayName: 'Ada', createdAt: base });
      addUser(db, 'b1', { displayName: 'B1', createdAt: base, invitedBy: 'ada' });
      addUser(db, 'b2', { displayName: 'B2', createdAt: base, invitedBy: 'ada' });
      addUser(db, 'b3', { displayName: 'B3', createdAt: base, invitedBy: 'ada' });
      addInvite(db, 'ADA1', 'ada', base, { usedBy: 'b1', usedAt: base + 1 });

      const adaPrompt = addPrompt(db, 'ada', base + 10);
      const b1Prompt = addPrompt(db, 'b1', base + 20);
      addAnswer(db, b1Prompt, 'b2', base + 30);
      assert.ok(adaPrompt > 0);

      const stats = growthStats(db);
      assert.equal(stats.members, 4);
      assert.equal(stats.membersActive, 3);
      assert.equal(stats.invitedMembers, 3);
      assert.equal(stats.invitedActivated, 2);
      assert.equal(stats.activationRate, 2 / 3);
      assert.equal(stats.viralCoefficient, 2);
      assert.equal(stats.prompts, 2);
      assert.equal(stats.answers, 1);
      assert.equal(stats.answersPerPrompt, 0.5);
      assert.equal(stats.unansweredPromptShare, 0.5);
    });
  });

  test('median time to first answer uses the middle value for odd counts and the mean for even', () => {
    withDb((db) => {
      const base = 1_700_000_000_000;
      addUser(db, 'author', { displayName: 'Author', createdAt: base });
      addUser(db, 'answerer', { displayName: 'Answerer', createdAt: base });

      const p1 = addPrompt(db, 'author', base);
      addAnswer(db, p1, 'answerer', base + 10 * MINUTE_MS);

      const p2 = addPrompt(db, 'author', base + HOUR_MS);
      addAnswer(db, p2, 'answerer', base + HOUR_MS + 20 * MINUTE_MS);

      const p3 = addPrompt(db, 'author', base + 2 * HOUR_MS);
      addAnswer(db, p3, 'answerer', base + 2 * HOUR_MS + 60 * MINUTE_MS);
      addAnswer(db, p3, 'answerer', base + 2 * HOUR_MS + 120 * MINUTE_MS);

      addPrompt(db, 'author', base + 3 * HOUR_MS);

      const odd = growthStats(db);
      assert.equal(odd.medianMinutesToFirstAnswer, 20);
      assert.equal(odd.unansweredPromptShare, 0.25);

      const p4 = addPrompt(db, 'author', base + 4 * HOUR_MS);
      addAnswer(db, p4, 'answerer', base + 4 * HOUR_MS + 30 * MINUTE_MS);

      const even = growthStats(db);
      assert.equal(even.medianMinutesToFirstAnswer, 25);
    });
  });

  test('unanswered share and answers per prompt count only eligible posts', () => {
    withDb((db) => {
      const base = 1_700_000_000_000;
      addUser(db, 'author', { displayName: 'Author', createdAt: base });
      addUser(db, 'answerer', { displayName: 'Answerer', createdAt: base });

      const p1 = addPrompt(db, 'author', base);
      addPrompt(db, 'author', base + 1000);
      addPrompt(db, 'author', base + 2000);
      addPrompt(db, 'author', base + 3000);
      addAnswer(db, p1, 'answerer', base + 4000);
      addAnswer(db, p1, 'answerer', base + 5000);

      const stats = growthStats(db);
      assert.equal(stats.prompts, 4);
      assert.equal(stats.answers, 2);
      assert.equal(stats.answersPerPrompt, 0.5);
      assert.equal(stats.unansweredPromptShare, 0.75);
    });
  });

  test('topInviters orders by activated desc, reports names and caps at 10', () => {
    withDb((db) => {
      const base = 1_700_000_000_000;
      addUser(db, 'top1', { displayName: 'Alice', createdAt: base });
      addUser(db, 'top2', { displayName: 'Bob', createdAt: base });
      addUser(db, 'top3', { displayName: 'Cara', createdAt: base });

      const invited = (inviter: string, id: string, posts: boolean, banned = false): void => {
        addUser(db, id, { displayName: id, createdAt: base, invitedBy: inviter, bannedAt: banned ? base + 1 : null });
        if (posts) {
          addPrompt(db, id, base + 10);
        }
      };

      for (let index = 1; index <= 3; index += 1) {
        invited('top1', `a${index}`, true);
      }
      invited('top1', 'a-banned', true, true);
      for (let index = 1; index <= 3; index += 1) {
        invited('top2', `b${index}`, index <= 2);
      }
      for (let index = 1; index <= 2; index += 1) {
        invited('top3', `c${index}`, index === 1);
      }
      for (let index = 0; index < 9; index += 1) {
        const inviter = `zero${index}`;
        addUser(db, inviter, { displayName: `Zero ${index}`, createdAt: base });
        invited(inviter, `z${index}`, false);
      }

      const stats = growthStats(db);
      assert.equal(stats.topInviters.length, 10);
      assert.deepEqual(stats.topInviters.slice(0, 3), [
        { userId: 'top1', displayName: 'Alice', invited: 3, activated: 3 },
        { userId: 'top2', displayName: 'Bob', invited: 3, activated: 2 },
        { userId: 'top3', displayName: 'Cara', invited: 2, activated: 1 },
      ]);
      for (let index = 1; index < stats.topInviters.length; index += 1) {
        assert.ok(stats.topInviters[index - 1].activated >= stats.topInviters[index].activated);
      }
      for (const row of stats.topInviters.slice(3)) {
        assert.equal(row.activated, 0);
        assert.equal(row.invited, 1);
      }
    });
  });

  test('sinceDays window filters created_at and viral coefficient uses members active before it', () => {
    withDb((db) => {
      const now = 10 * DAY_MS;
      addUser(db, 'old', { displayName: 'Old Timer', createdAt: 0 });
      addUser(db, 'quiet', { displayName: 'Quiet', createdAt: DAY_MS });
      addUser(db, 'newbie', { displayName: 'Newbie', createdAt: 6 * DAY_MS, invitedBy: 'old' });
      addUser(db, 'newbie2', { displayName: 'Newbie 2', createdAt: 6 * DAY_MS, invitedBy: 'old' });

      const oldPrompt = addPrompt(db, 'old', DAY_MS);
      addAnswer(db, oldPrompt, 'old', DAY_MS + 10 * MINUTE_MS);
      const newPrompt = addPrompt(db, 'newbie', 7 * DAY_MS);
      addAnswer(db, newPrompt, 'old', 7 * DAY_MS + 20 * MINUTE_MS);

      addInvite(db, 'OLD1', 'old', DAY_MS);
      addInvite(db, 'NEW1', 'old', 6 * DAY_MS, { usedBy: 'newbie', usedAt: 6 * DAY_MS });
      addInvite(db, 'NEW2', 'old', 6 * DAY_MS);

      const windowed = growthStats(db, { now, sinceDays: 5 });
      assert.equal(windowed.members, 2);
      assert.equal(windowed.membersActive, 2);
      assert.equal(windowed.invitesIssued, 2);
      assert.equal(windowed.invitesUsed, 1);
      assert.equal(windowed.inviteUseRate, 0.5);
      assert.equal(windowed.invitedMembers, 2);
      assert.equal(windowed.invitedActivated, 1);
      assert.equal(windowed.activationRate, 0.5);
      assert.equal(windowed.viralCoefficient, 1);
      assert.equal(windowed.prompts, 1);
      assert.equal(windowed.answers, 1);
      assert.equal(windowed.answersPerPrompt, 1);
      assert.equal(windowed.unansweredPromptShare, 0);
      assert.equal(windowed.medianMinutesToFirstAnswer, 20);
      assert.deepEqual(windowed.topInviters, [
        { userId: 'old', displayName: 'Old Timer', invited: 2, activated: 1 },
      ]);

      const allTime = growthStats(db, { now });
      assert.equal(allTime.members, 4);
      assert.equal(allTime.membersActive, 2);
      assert.equal(allTime.invitesIssued, 3);
      assert.equal(allTime.invitesUsed, 1);
      assert.equal(allTime.inviteUseRate, 1 / 3);
      assert.equal(allTime.invitedMembers, 2);
      assert.equal(allTime.invitedActivated, 1);
      assert.equal(allTime.activationRate, 0.5);
      assert.equal(allTime.viralCoefficient, 1);
      assert.equal(allTime.prompts, 2);
      assert.equal(allTime.answers, 2);
      assert.equal(allTime.answersPerPrompt, 1);
      assert.equal(allTime.unansweredPromptShare, 0);
      assert.equal(allTime.medianMinutesToFirstAnswer, 15);
    });
  });
});
