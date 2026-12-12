import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, test } from 'node:test';
import { createApp } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys } from './fakePasskeys.ts';
import { SlidingWindowRateLimiter } from './rateLimit.ts';

describe('SlidingWindowRateLimiter', () => {
  test('prune(now) removes expired keys and keeps active ones', () => {
    const limiter = new SlidingWindowRateLimiter(3, 10_000, 100);
    limiter.check('expired-1', 1_000);
    limiter.check('expired-2', 2_000);
    limiter.check('active-1', 8_000);
    assert.equal(limiter.size, 3);

    const removed = limiter.prune(12_000);
    assert.equal(removed, 2);
    assert.equal(limiter.size, 1);

    // active-1 still has its hit from t=8_000 counted inside the window at t=12_000
    assert.equal(limiter.check('active-1', 12_000).allowed, true);
    assert.equal(limiter.check('active-1', 12_000).allowed, true);
    assert.equal(limiter.check('active-1', 12_000).allowed, false);
  });

  test('map size never exceeds maxEntries across 10 expired batches of unique keys', () => {
    const maxEntries = 20;
    const windowMs = 1_000;
    const limiter = new SlidingWindowRateLimiter(5, windowMs, maxEntries);

    for (let batch = 0; batch < 10; batch += 1) {
      const now = batch * (windowMs + 100);
      for (let i = 0; i < maxEntries + 5; i += 1) {
        const verdict = limiter.check(`batch-${batch}-ip-${i}`, now);
        assert.equal(verdict.allowed, true);
        assert.ok(limiter.size <= maxEntries, `size ${limiter.size} exceeded maxEntries ${maxEntries}`);
      }
    }

    assert.ok(limiter.size <= maxEntries);
  });

  test('prunes expired keys before evicting active keys when reaching capacity', () => {
    const limiter = new SlidingWindowRateLimiter(1, 10_000, 3);

    // Insert 2 keys at t=0 and 1 active key at t=9_000
    limiter.check('old-1', 0);
    limiter.check('old-2', 0);
    limiter.check('active', 9_000);
    assert.equal(limiter.size, 3);

    // At t=11_000, old-1 and old-2 are expired while active is still within window
    assert.equal(limiter.check('new-1', 11_000).allowed, true);
    assert.equal(limiter.size, 2);

    // active must NOT have been evicted and must still be rate-limited
    const activeVerdict = limiter.check('active', 11_000);
    assert.equal(activeVerdict.allowed, false);
    assert.equal(activeVerdict.retryAfterSeconds, 8);
  });

  test('evicts oldest entries first when capacity is reached with all active keys', () => {
    const limiter = new SlidingWindowRateLimiter(1, 60_000, 3);

    limiter.check('oldest', 1_000);
    limiter.check('middle', 2_000);
    limiter.check('newest', 3_000);
    assert.equal(limiter.size, 3);

    // Adding a 4th active key evicts 'oldest' while retaining 'middle' and 'newest'
    assert.equal(limiter.check('fourth', 4_000).allowed, true);
    assert.equal(limiter.size, 3);

    assert.equal(limiter.check('middle', 4_000).allowed, false);
    assert.equal(limiter.check('newest', 4_000).allowed, false);
    // 'oldest' was evicted, so it starts a fresh window when checked again
    assert.equal(limiter.check('oldest', 4_000).allowed, true);
    assert.equal(limiter.size, 3);
  });

  test('active keys below capacity receive accurate Retry-After values and HTTP 429', async () => {
    const limiter = new SlidingWindowRateLimiter(2, 10_000, 50);
    assert.deepEqual(limiter.check('user-a', 1_000), { allowed: true, retryAfterSeconds: 0 });
    assert.deepEqual(limiter.check('user-a', 3_000), { allowed: true, retryAfterSeconds: 0 });
    assert.deepEqual(limiter.check('user-a', 4_500), { allowed: false, retryAfterSeconds: 7 });

    // Also verify createApp accepts maxEntries overrides and preserves 429 + Retry-After behavior
    let currentTime = 100_000;
    const db = createDatabase(':memory:');
    const app = createApp({
      db,
      now: () => currentTime,
      passkeys: fakePasskeys(),
      authRateLimit: { max: 2, windowMs: 10_000, maxEntries: 5 },
      rateLimit: { maxEntries: 5 },
      ipRateLimit: { maxEntries: 5 },
      reportRateLimit: { maxEntries: 5 },
    });
    const server: Server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      assert.equal((await fetch(`${baseUrl}/api/invites/ABCDEFGHJK`)).status, 200);
      currentTime += 2_000;
      assert.equal((await fetch(`${baseUrl}/api/invites/ABCDEFGHJK`)).status, 200);
      currentTime += 1_500;
      const blocked = await fetch(`${baseUrl}/api/invites/ABCDEFGHJK`);
      assert.equal(blocked.status, 429);
      assert.equal(blocked.headers.get('retry-after'), '7');
      const body = (await blocked.json()) as { error: string };
      assert.match(body.error, /Too many sign-in attempts/);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      db.close();
    }
  });
});
