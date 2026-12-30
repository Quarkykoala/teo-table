import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import type { WallAnswer, WallPage, WallPrompt, WallUser } from '../types.ts';
import { createRootInvites } from './accounts.ts';
import { createApp } from './app.ts';
import { createDatabase, migrate } from './db.ts';
import { fakePasskeys, fakeResponse } from './fakePasskeys.ts';
import { encodeWallCursor, parseCursor, parseSort } from './validation.ts';
import { createAnswer, createPrompt, deleteOwnAnswer, listWall } from './wall.ts';

describe('sort and cursor validation', () => {
  test('parseSort accepts activity, newest, or empty and rejects others', () => {
    assert.deepEqual(parseSort(undefined), { ok: true, value: undefined });
    assert.deepEqual(parseSort(''), { ok: true, value: undefined });
    assert.deepEqual(parseSort('activity'), { ok: true, value: 'activity' });
    assert.deepEqual(parseSort('newest'), { ok: true, value: 'newest' });
    assert.equal(parseSort('popular').ok, false);
    assert.equal(parseSort(123).ok, false);
  });

  test('encodeWallCursor and parseCursor round-trip and reject malformed cursors', () => {
    const encoded = encodeWallCursor(1_765_311_584_479, 6);
    assert.deepEqual(parseCursor(encoded), {
      ok: true,
      value: { lastActivityAt: 1_765_311_584_479, id: 6 },
    });
    assert.deepEqual(parseCursor(undefined), { ok: true, value: undefined });
    assert.deepEqual(parseCursor(''), { ok: true, value: undefined });
    assert.equal(parseCursor('not-valid-cursor!').ok, false);
    assert.equal(parseCursor(Buffer.from('abc:1').toString('base64url')).ok, false);
    assert.equal(parseCursor(Buffer.from('1000:0').toString('base64url')).ok, false);
    assert.equal(parseCursor(Buffer.from('-1:5').toString('base64url')).ok, false);
  });
});

describe('last_activity_at migration and indexing', () => {
  test('migrate backfills last_activity_at from latest non-hidden answer and creates index', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, created_at INTEGER NOT NULL)`);
    db.exec(`CREATE TABLE prompts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, text TEXT NOT NULL,
      anonymous INTEGER NOT NULL DEFAULT 0, compose_ms INTEGER NOT NULL DEFAULT 0, keystrokes INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL)`);
    db.exec(`CREATE TABLE answers (id INTEGER PRIMARY KEY AUTOINCREMENT, prompt_id INTEGER NOT NULL, user_id TEXT NOT NULL,
      text TEXT NOT NULL, anonymous INTEGER NOT NULL DEFAULT 0, compose_ms INTEGER NOT NULL DEFAULT 0,
      keystrokes INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
    db.exec(`CREATE TABLE reports (id INTEGER PRIMARY KEY AUTOINCREMENT, item_type TEXT NOT NULL, item_id INTEGER NOT NULL,
      user_id TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(item_type, item_id, user_id))`);

    db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run('u1', 'Alice', 100);
    db.prepare('INSERT INTO prompts (id, user_id, text, created_at) VALUES (?, ?, ?, ?)').run(1, 'u1', 'Old prompt', 1000);
    db.prepare('INSERT INTO prompts (id, user_id, text, created_at) VALUES (?, ?, ?, ?)').run(2, 'u1', 'Newer prompt', 2000);
    db.prepare('INSERT INTO answers (id, prompt_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').run(
      10,
      1,
      'u1',
      'Fresh answer on old prompt',
      5000,
    );

    migrate(db);
    migrate(db); // idempotent

    const page = listWall(db, { sort: 'activity', limit: 10 });
    assert.deepEqual(
      page.prompts.map((p) => p.id),
      [1, 2],
    );
    assert.equal(page.prompts[0].lastActivityAt, new Date(5000).toISOString());
    assert.equal(page.prompts[1].lastActivityAt, new Date(2000).toISOString());

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'prompts'")
      .all() as Array<{ name: string }>;
    assert.ok(indexes.some((idx) => idx.name === 'idx_prompts_last_activity'));

    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT p.id FROM prompts p
         WHERE (p.last_activity_at, p.id) < (?, ?)
         ORDER BY p.last_activity_at DESC, p.id DESC
         LIMIT 20`,
      )
      .all(5000, 1) as Array<{ detail: string }>;
    assert.ok(
      plan.some((step) => step.detail.includes('idx_prompts_last_activity')),
      `expected idx_prompts_last_activity in plan: ${JSON.stringify(plan)}`,
    );

    db.close();
  });
});

describe('activity sorting and composite cursor pagination', () => {
  test('orders by lastActivityAt DESC, id DESC with tie-breaking and zero duplicates across cursor pages', () => {
    const db = createDatabase(':memory:');
    db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run('u1', 'TwoTable', 1);

    // Create 12 prompts, with intentional timestamp ties on prompts 8, 9, 10
    const baseTime = 1_700_000_000_000;
    for (let i = 1; i <= 12; i += 1) {
      const ts = i >= 8 && i <= 10 ? baseTime + 80_000 : baseTime + i * 10_000;
      createPrompt(
        db,
        { userId: 'u1', text: `Prompt #${i}`, anonymous: false, composeMs: 1000, keystrokes: 10 },
        ts,
      );
    }

    // Answer Prompt #1 and then Prompt #6 with newer timestamps
    const answer1Time = baseTime + 500_000;
    const answer6Time = baseTime + 600_000;
    createAnswer(
      db,
      { userId: 'u1', promptId: 1, text: 'Answer on #1', anonymous: false, composeMs: 1000, keystrokes: 12 },
      answer1Time,
    );
    createAnswer(
      db,
      { userId: 'u1', promptId: 6, text: 'Answer on #6', anonymous: false, composeMs: 1000, keystrokes: 12 },
      answer6Time,
    );

    const activityFull = listWall(db, { sort: 'activity', limit: 20 });
    assert.deepEqual(
      activityFull.prompts.map((p) => p.id),
      [6, 1, 12, 11, 10, 9, 8, 7, 5, 4, 3, 2],
    );
    assert.equal(activityFull.prompts[0].lastActivityAt, new Date(answer6Time).toISOString());
    assert.equal(activityFull.prompts[1].lastActivityAt, new Date(answer1Time).toISOString());
    assert.equal(activityFull.nextCursor, null);

    const newestFull = listWall(db, { sort: 'newest', limit: 20 });
    assert.deepEqual(
      newestFull.prompts.map((p) => p.id),
      [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
    );

    // Paginate activity mode with limit=5 using nextCursor
    const collectedActivity: number[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard += 1) {
      const parsed = parseCursor(cursor);
      assert.equal(parsed.ok, true);
      const page = listWall(db, { sort: 'activity', cursor: parsed.ok ? parsed.value : undefined, limit: 5 });
      collectedActivity.push(...page.prompts.map((p) => p.id));
      cursor = page.nextCursor;
      if (cursor === null) {
        break;
      }
    }
    assert.deepEqual(collectedActivity, [6, 1, 12, 11, 10, 9, 8, 7, 5, 4, 3, 2]);
    assert.equal(new Set(collectedActivity).size, 12);

    // Paginate with limit=2 across the timestamp tie (10, 9, 8)
    const collectedSmall: number[] = [];
    cursor = null;
    for (let guard = 0; guard < 20; guard += 1) {
      const parsed = parseCursor(cursor);
      assert.equal(parsed.ok, true);
      const page = listWall(db, { sort: 'activity', cursor: parsed.ok ? parsed.value : undefined, limit: 2 });
      collectedSmall.push(...page.prompts.map((p) => p.id));
      cursor = page.nextCursor;
      if (cursor === null) {
        break;
      }
    }
    assert.deepEqual(collectedSmall, [6, 1, 12, 11, 10, 9, 8, 7, 5, 4, 3, 2]);
    assert.equal(new Set(collectedSmall).size, 12);

    db.close();
  });

  test('HTTP API supports sort=activity, sort=newest, cursor, backward-compatible before, and answer bump', async () => {
    let clock = 1_700_000_000_000;
    const db = createDatabase(':memory:');
    const app = createApp({
      db,
      now: () => {
        clock += 1_000;
        return clock;
      },
      passkeys: fakePasskeys(),
      authRateLimit: { max: 10_000 },
      rateLimit: { max: 10_000 },
      ipRateLimit: { max: 10_000 },
    });
    const server: Server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // Join as a member
      const [inviteCode] = createRootInvites(db, 1, clock);
      const startRes = await fetch(`${baseUrl}/api/auth/register/options`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inviteCode, displayName: 'Camus', adult: true, acceptTerms: true }),
      });
      const started = (await startRes.json()) as { ceremonyId: string; options: unknown };
      const verifyRes = await fetch(`${baseUrl}/api/auth/register/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ceremonyId: started.ceremonyId,
          response: fakeResponse('cred-sort-test', started.options),
        }),
      });
      assert.equal(verifyRes.status, 201);
      const cookie = verifyRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      assert.ok(cookie);
      const user = (await verifyRes.json()) as WallUser;
      assert.equal(user.signedIn, true);

      // Post 6 prompts
      const promptIds: number[] = [];
      for (let i = 1; i <= 6; i += 1) {
        const res = await fetch(`${baseUrl}/api/prompts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            text: `Question number ${i} for the wall?`,
            anonymous: false,
            composeMs: 3_000,
            keystrokes: 30,
          }),
        });
        assert.equal(res.status, 201);
        const body = (await res.json()) as { prompt: WallPrompt };
        assert.equal(body.prompt.lastActivityAt, body.prompt.createdAt);
        promptIds.push(body.prompt.id);
      }

      // Answer the oldest prompt (#1)
      const ansRes = await fetch(`${baseUrl}/api/prompts/${promptIds[0]}/answers`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          text: 'Bringing the first prompt back to the top.',
          anonymous: false,
          composeMs: 4_000,
          keystrokes: 42,
        }),
      });
      assert.equal(ansRes.status, 201);
      const { answer } = (await ansRes.json()) as { answer: WallAnswer };

      // Default GET /api/wall uses activity sort -> prompt #1 is first
      const defaultWall = (await (await fetch(`${baseUrl}/api/wall?limit=20`)).json()) as WallPage;
      assert.equal(defaultWall.prompts[0].id, promptIds[0]);
      assert.equal(defaultWall.prompts[0].lastActivityAt, answer.createdAt);

      // sort=newest preserves [6, 5, 4, 3, 2, 1]
      const newestWall = (await (await fetch(`${baseUrl}/api/wall?limit=20&sort=newest`)).json()) as WallPage;
      assert.deepEqual(
        newestWall.prompts.map((p) => p.id),
        [...promptIds].reverse(),
      );

      // Cursor pagination with limit=2 in sort=activity
      const page1 = (await (await fetch(`${baseUrl}/api/wall?limit=2&sort=activity`)).json()) as WallPage;
      assert.equal(page1.prompts.length, 2);
      assert.ok(page1.nextCursor);
      const page2 = (await (
        await fetch(`${baseUrl}/api/wall?limit=2&sort=activity&cursor=${encodeURIComponent(page1.nextCursor)}`)
      ).json()) as WallPage;
      assert.equal(page2.prompts.length, 2);
      assert.ok(page2.nextCursor);
      const page3 = (await (
        await fetch(`${baseUrl}/api/wall?limit=2&sort=activity&cursor=${encodeURIComponent(page2.nextCursor)}`)
      ).json()) as WallPage;
      assert.equal(page3.prompts.length, 2);
      assert.equal(page3.nextCursor, null);

      const allIds = [...page1.prompts, ...page2.prompts, ...page3.prompts].map((p) => p.id);
      assert.deepEqual(allIds, [promptIds[0], promptIds[5], promptIds[4], promptIds[3], promptIds[2], promptIds[1]]);

      // Invalid sort & cursor return 400
      const badSort = await fetch(`${baseUrl}/api/wall?sort=hot`);
      assert.equal(badSort.status, 400);
      const badCursor = await fetch(`${baseUrl}/api/wall?cursor=%%%`);
      assert.equal(badCursor.status, 400);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      db.close();
    }
  });

  test('deleteOwnAnswer recomputes prompt last_activity_at', () => {
    const db = createDatabase(':memory:');
    try {
      const now = 1_700_000_000_000;
      db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run('u1', 'Ada', now);
      const p1 = createPrompt(db, { userId: 'u1', text: 'Older prompt', anonymous: false, composeMs: 1000, keystrokes: 10 }, now);
      const p2 = createPrompt(db, { userId: 'u1', text: 'Newer prompt', anonymous: false, composeMs: 1000, keystrokes: 10 }, now + 10_000);
      const ans = createAnswer(db, { userId: 'u1', promptId: p1.id, text: 'Bump answer', anonymous: false, composeMs: 1000, keystrokes: 10 }, now + 50_000);
      assert.ok(ans);

      // Before deletion, p1 is ranked first due to the answer.
      assert.deepEqual(listWall(db, { sort: 'activity', limit: 10 }).prompts.map((p) => p.id), [p1.id, p2.id]);

      // After deleting the answer, p1's last_activity_at reverts to its created_at, so p2 ranks first.
      assert.equal(deleteOwnAnswer(db, 'u1', ans.id), true);
      const afterDelete = listWall(db, { sort: 'activity', limit: 10 });
      assert.deepEqual(afterDelete.prompts.map((p) => p.id), [p2.id, p1.id]);
      assert.equal(afterDelete.prompts[1].lastActivityAt, p1.createdAt);
    } finally {
      db.close();
    }
  });
});
