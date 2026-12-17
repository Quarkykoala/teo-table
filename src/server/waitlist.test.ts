/** Email waitlist, encryption at rest, drip invite dispatch, passkey join tracking, and suppression. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { InviteLookup, WaitlistResponse, WallPage } from '../types.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase, seedIfEmpty } from './db.ts';
import type { EmailSendResult, EmailSender, WaitlistInviteEmail } from './email.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import {
  decryptWaitlistEmail,
  dispatchWaitlistDrip,
  encryptWaitlistEmail,
  enqueueWaitlist,
  estimatedWaitHours,
  getWaitlistSummary,
  parseDripDailyCap,
  parseDripIntervalMinutes,
  parseDripMinWaitHours,
  suppressWaitlistByEmail,
} from './waitlist.ts';

type Db = CreateAppOptions['db'];

interface Ctx {
  baseUrl: string;
  db: Db;
  getNow: () => number;
  setNow: (value: number) => void;
}

const TEST_ENCRYPTION_KEY = 'test-waitlist-encryption-key-for-aes-256-gcm';
const TEST_WEBHOOK_SECRET = 'test-bounce-webhook-secret';
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

function recordingSender(): { sender: EmailSender; sent: string[] } {
  const sent: string[] = [];
  const sender: EmailSender = {
    async sendWaitlistInvite(email): Promise<EmailSendResult> {
      sent.push(email.to);
      return { ok: true, messageId: `msg-${sent.length}` };
    },
  };
  return { sender, sent };
}

async function signupAt(ctx: Ctx, email: string, at: number): Promise<void> {
  ctx.setNow(at);
  const res = await call<WaitlistResponse>(ctx, 'POST', '/api/waitlist', { body: { email } });
  assert.equal(res.status, 200);
}

async function withServer(
  run: (ctx: Ctx) => Promise<void>,
  overrides: Partial<CreateAppOptions> = {},
): Promise<void> {
  const db = createDatabase(':memory:');
  seedIfEmpty(db, 1_700_000_000_000);
  let currentNow = 1_700_000_000_000;
  const server: Server = createApp({
    db,
    now: () => currentNow,
    passkeys: fakePasskeys(),
    authRateLimit: { max: 10_000 },
    waitlistRateLimit: { max: 100, windowMs: 60_000 },
    waitlistEncryptionKey: TEST_ENCRYPTION_KEY,
    waitlistWebhookSecret: TEST_WEBHOOK_SECRET,
    ...overrides,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run({
      baseUrl: `http://127.0.0.1:${port}`,
      db,
      getNow: () => currentNow,
      setNow: (value) => {
        currentNow = value;
      },
    });
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    db.close();
  }
}

async function call<T = Record<string, unknown>>(
  ctx: Ctx,
  method: 'GET' | 'POST',
  path: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: T; headers: Headers }> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}) };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const response = await fetch(`${ctx.baseUrl}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, body: (await response.json()) as T, headers: response.headers };
}

test('waitlist validates email, normalizes casing, deduplicates without enumeration, and encrypts at rest', async () => {
  await withServer(async (ctx) => {
    for (const bad of [undefined, '', 'not-an-email', 'a@b', 'a@b..com', 'spaces in@example.com']) {
      const res = await call<{ error: string }>(ctx, 'POST', '/api/waitlist', { body: { email: bad } });
      assert.equal(res.status, 400, String(bad));
      assert.match(res.body.error, /valid email/i);
    }

    const tooLongNote = await call<{ error: string }>(ctx, 'POST', '/api/waitlist', {
      body: { email: 'alice@example.com', note: 'x'.repeat(281) },
    });
    assert.equal(tooLongNote.status, 400);

    const first = await call<WaitlistResponse>(ctx, 'POST', '/api/waitlist', {
      body: { email: '  Alice@Example.COM ', note: 'Heard from a friend' },
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.ok, true);
    assert.ok(first.body.message.length > 0);

    // Submitting the same address again with different casing returns the exact same confirmation
    // and does not create a duplicate row.
    const second = await call<WaitlistResponse>(ctx, 'POST', '/api/waitlist', {
      body: { email: 'alice@example.com' },
    });
    assert.equal(second.status, 200);
    assert.deepEqual(second.body, first.body);

    const rows = ctx.db
      .prepare('SELECT email_encrypted AS emailEncrypted, note, status FROM waitlist_entries')
      .all() as Array<{ emailEncrypted: string; note: string | null; status: string }>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'pending');
    assert.equal(rows[0].note, 'Heard from a friend');
    assert.ok(rows[0].emailEncrypted.startsWith('enc:v1:'));
    assert.equal(rows[0].emailEncrypted.includes('alice@example.com'), false);
    assert.equal(decryptWaitlistEmail(rows[0].emailEncrypted, TEST_ENCRYPTION_KEY), 'alice@example.com');

    // No waitlist PII leaks into /api/wall.
    const wall = await call<WallPage>(ctx, 'GET', '/api/wall?limit=50');
    assert.equal(wall.status, 200);
    assert.equal(JSON.stringify(wall.body).includes('alice@example.com'), false);
  });
});

test('waitlist honeypot silently ignores bots and per-IP rate limiting returns 429', async () => {
  await withServer(
    async (ctx) => {
      const bot = await call<WaitlistResponse>(ctx, 'POST', '/api/waitlist', {
        body: { email: 'bot@example.com', website: 'https://spam.example' },
      });
      assert.equal(bot.status, 200);
      assert.equal(bot.body.ok, true);
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM waitlist_entries').get()?.n, 0);

      const ok1 = await call<WaitlistResponse>(ctx, 'POST', '/api/waitlist', {
        body: { email: 'real1@example.com' },
      });
      assert.equal(ok1.status, 200);

      const limited = await call<{ error: string }>(ctx, 'POST', '/api/waitlist', {
        body: { email: 'real2@example.com' },
      });
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    },
    { waitlistRateLimit: { max: 2, windowMs: 60_000 } },
  );
});

test('drip dispatcher mints valid 10-char invites in FIFO order and marks records joined after passkey registration', async () => {
  await withServer(async (ctx) => {
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'first@example.com' } });
    ctx.setNow(ctx.getNow() + 1_000);
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'second@example.com' } });
    ctx.setNow(ctx.getNow() + 1_000);
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'third@example.com' } });

    const sent: WaitlistInviteEmail[] = [];
    const sender: EmailSender = {
      async sendWaitlistInvite(email) {
        sent.push(email);
        return { ok: true, messageId: `msg-${sent.length}` };
      },
    };

    const drip = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 2,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: ctx.getNow(),
      inviteExpiryMs: 7 * 24 * 60 * 60_000,
      encryptionKey: TEST_ENCRYPTION_KEY,
    });

    assert.equal(drip.attemptedCount, 2);
    assert.equal(drip.invitedCount, 2);
    assert.equal(drip.bouncedCount, 0);
    assert.equal(drip.failedCount, 0);
    assert.equal(sent.length, 2);
    assert.equal(sent[0].to, 'first@example.com');
    assert.equal(sent[1].to, 'second@example.com');
    assert.equal(sent[0].inviteCode.length, 10);
    assert.equal(sent[0].inviteUrl, `${ctx.baseUrl}/join/${sent[0].inviteCode}`);

    // Minted invite code is accepted by GET /api/invites/:code.
    const lookup = await call<InviteLookup>(ctx, 'GET', `/api/invites/${sent[0].inviteCode}`);
    assert.equal(lookup.status, 200);
    assert.deepEqual(lookup.body, { valid: true, inviterName: null });

    // Completing passkey registration via /join/:code marks the waitlist record as joined.
    const joined = await joinWithInvite(ctx.baseUrl, sent[0].inviteCode, 'First Member');
    assert.ok(joined.cookie.startsWith('tt_session='));
    assert.ok(joined.credentialId.length > 0);

    const firstRow = ctx.db
      .prepare('SELECT status, joined_at AS joinedAt, joined_user_id AS joinedUserId FROM waitlist_entries WHERE invite_code = ?')
      .get(sent[0].inviteCode) as { status: string; joinedAt: number | null; joinedUserId: string | null };
    assert.equal(firstRow.status, 'joined');
    assert.ok(firstRow.joinedAt !== null);
    assert.ok(firstRow.joinedUserId !== null);

    // Advance past invite expiry: second invite becomes invalid and transitions to expired on next drip run.
    ctx.setNow(ctx.getNow() + 8 * 24 * 60 * 60_000);
    const expiredLookup = await call<InviteLookup>(ctx, 'GET', `/api/invites/${sent[1].inviteCode}`);
    assert.equal(expiredLookup.status, 200);
    assert.equal(expiredLookup.body.valid, false);

    const secondDrip = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 1,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: ctx.getNow(),
      inviteExpiryMs: 7 * 24 * 60 * 60_000,
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    assert.equal(secondDrip.expiredCount, 1);
    assert.equal(secondDrip.invitedCount, 1);
    assert.equal(sent[2].to, 'third@example.com');

    assert.deepEqual(getWaitlistSummary(ctx.db), {
      pending: 0,
      invited: 1,
      joined: 1,
      expired: 1,
      suppressed: 0,
    });
  });
});

test('unsubscribed and bounced addresses are suppressed and skipped by future drip runs', async () => {
  await withServer(async (ctx) => {
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'unsub@example.com' } });
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'webhook-bounce@example.com' } });
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'smtp-bounce@example.com' } });
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'healthy@example.com' } });

    // Unsubscribe first entry using its token.
    const unsubToken = (
      ctx.db.prepare('SELECT unsubscribe_token AS token FROM waitlist_entries ORDER BY id ASC LIMIT 1').get() as {
        token: string;
      }
    ).token;
    const unsubRes = await call<{ ok: boolean }>(
      ctx,
      'POST',
      '/api/waitlist/unsubscribe',
      { body: { token: unsubToken } },
    );
    assert.equal(unsubRes.status, 200);
    assert.equal(unsubRes.body.ok, true);

    // Bounce webhook requires secret.
    const unauthBounce = await call(ctx, 'POST', '/api/waitlist/bounce', {
      body: { email: 'webhook-bounce@example.com' },
    });
    assert.equal(unauthBounce.status, 401);

    const authBounce = await call<{ ok: boolean; suppressedCount: number }>(ctx, 'POST', '/api/waitlist/bounce', {
      headers: { Authorization: `Bearer ${TEST_WEBHOOK_SECRET}` },
      body: { email: 'webhook-bounce@example.com' },
    });
    assert.equal(authBounce.status, 200);
    assert.equal(authBounce.body.suppressedCount, 1);

    // Drip encounters a bounce on smtp-bounce@example.com and succeeds on healthy@example.com.
    const attempted: string[] = [];
    const sender: EmailSender = {
      async sendWaitlistInvite(email): Promise<EmailSendResult> {
        attempted.push(email.to);
        if (email.to === 'smtp-bounce@example.com') {
          return { ok: false, bounced: true, error: 'Mailbox does not exist' };
        }
        return { ok: true, messageId: 'ok-1' };
      },
    };

    const result = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 10,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: ctx.getNow(),
      encryptionKey: TEST_ENCRYPTION_KEY,
    });

    assert.deepEqual(attempted, ['smtp-bounce@example.com', 'healthy@example.com']);
    assert.equal(result.invitedCount, 1);
    assert.equal(result.bouncedCount, 1);

    // Re-running drip skips all suppressed addresses, including smtp-bounce@example.com.
    attempted.length = 0;
    const rerun = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 10,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: ctx.getNow() + 60_000,
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    assert.equal(rerun.attemptedCount, 0);
    assert.deepEqual(attempted, []);

    // Re-submitting a suppressed address still returns generic 200 without re-queuing.
    const resubmit = await call<WaitlistResponse>(ctx, 'POST', '/api/waitlist', {
      body: { email: 'unsub@example.com' },
    });
    assert.equal(resubmit.status, 200);
    assert.equal(resubmit.body.ok, true);
    assert.equal(getWaitlistSummary(ctx.db).pending, 0);
    assert.equal(getWaitlistSummary(ctx.db).suppressed, 3);
  });
});

test('transient email failure keeps entry pending and removes unused minted invite', async () => {
  await withServer(async (ctx) => {
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'retry@example.com' } });

    const failingSender: EmailSender = {
      async sendWaitlistInvite() {
        return { ok: false, bounced: false, error: 'Temporary 503' };
      },
    };

    const firstTry = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 5,
      appOrigin: ctx.baseUrl,
      emailSender: failingSender,
      now: ctx.getNow(),
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    assert.equal(firstTry.failedCount, 1);
    assert.equal(firstTry.invitedCount, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM invites').get()?.n, 0);
    assert.equal(getWaitlistSummary(ctx.db).pending, 1);

    const enc = encryptWaitlistEmail('retry@example.com', TEST_ENCRYPTION_KEY);
    assert.equal(decryptWaitlistEmail(enc, TEST_ENCRYPTION_KEY), 'retry@example.com');
  });
});

test('unsubscribe link GET only shows a confirm form; the POST from that form unsubscribes', async () => {
  await withServer(async (ctx) => {
    await call(ctx, 'POST', '/api/waitlist', { body: { email: 'scanner@example.com' } });
    const token = (
      ctx.db.prepare('SELECT unsubscribe_token AS token FROM waitlist_entries ORDER BY id ASC LIMIT 1').get() as {
        token: string;
      }
    ).token;
    const suppressed = (): boolean =>
      (ctx.db.prepare('SELECT suppressed_at AS at FROM waitlist_entries WHERE unsubscribe_token = ?').get(token) as {
        at: number | null;
      }).at !== null;
    const url = `${ctx.baseUrl}/api/waitlist/unsubscribe?token=${encodeURIComponent(token)}`;

    // A browser, link preview or email security scanner opening the link must not unsubscribe.
    for (const accept of ['text/html,application/xhtml+xml', '*/*']) {
      await fetch(url, { headers: { Accept: accept } }).then((r) => r.text());
    }
    const page = await fetch(url, { headers: { Accept: 'text/html' } });
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.match(html, /<form method="post" action="\/api\/waitlist\/unsubscribe\?token=/);
    assert.equal(suppressed(), false, 'GET must not unsubscribe');

    // Submitting the confirm form (urlencoded, token in the query string) unsubscribes.
    const submit = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' },
      body: '',
    });
    assert.equal(submit.status, 200);
    assert.match(await submit.text(), /unsubscribed/i);
    assert.equal(suppressed(), true);

    // RFC 8058 one-click POST from a mail client also works and returns JSON.
    const oneClick = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    assert.equal(oneClick.status, 200);
    assert.equal(((await oneClick.json()) as { ok: boolean }).ok, true);

    // Tokens can't be probed: an unknown token gets the same success response.
    const unknown = await call<{ ok: boolean }>(ctx, 'POST', '/api/waitlist/unsubscribe?token=nope');
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.ok, true);

    // Markup in the token is escaped in the form action.
    const hostile = await fetch(`${ctx.baseUrl}/api/waitlist/unsubscribe?token=${encodeURIComponent('"><script>x</script>')}`, {
      headers: { Accept: 'text/html' },
    }).then((r) => r.text());
    assert.doesNotMatch(hostile, /<script>/);
  });
});

test('drip respects minWaitMs and only invites entries old enough', async () => {
  await withServer(async (ctx) => {
    const t0 = ctx.getNow();
    await signupAt(ctx, 'old@example.com', t0);
    await signupAt(ctx, 'young@example.com', t0 + 2 * HOUR);
    const { sender, sent } = recordingSender();

    const first = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 10,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: t0 + 12 * HOUR,
      minWaitMs: 12 * HOUR,
      dailyCap: 10,
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    assert.equal(first.attemptedCount, 1);
    assert.equal(first.invitedCount, 1);
    assert.deepEqual(sent, ['old@example.com']);

    sent.length = 0;
    const second = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 10,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: t0 + 14 * HOUR,
      minWaitMs: 12 * HOUR,
      dailyCap: 10,
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    assert.equal(second.attemptedCount, 1);
    assert.equal(second.invitedCount, 1);
    assert.deepEqual(sent, ['young@example.com']);
  });
});

test('drip selects eligible entries oldest first when capped', async () => {
  await withServer(async (ctx) => {
    const t0 = ctx.getNow();
    await signupAt(ctx, 'first@example.com', t0);
    await signupAt(ctx, 'second@example.com', t0 + HOUR);
    await signupAt(ctx, 'third@example.com', t0 + 2 * HOUR);
    const { sender, sent } = recordingSender();

    const result = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 10,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: t0 + 14 * HOUR,
      minWaitMs: 12 * HOUR,
      dailyCap: 2,
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    assert.equal(result.attemptedCount, 2);
    assert.equal(result.invitedCount, 2);
    assert.deepEqual(sent, ['first@example.com', 'second@example.com']);
    assert.equal(getWaitlistSummary(ctx.db).pending, 1);
  });
});

test('drip daily cap counts invites already sent in the last 24 hours', async () => {
  await withServer(async (ctx) => {
    const t0 = ctx.getNow();
    for (let i = 0; i < 6; i += 1) {
      await signupAt(ctx, `user${i}@example.com`, t0 + i * 60_000);
    }
    const { sender, sent } = recordingSender();
    const options = {
      batchSize: 10,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      minWaitMs: 12 * HOUR,
      dailyCap: 2,
      encryptionKey: TEST_ENCRYPTION_KEY,
    };

    const firstNow = t0 + 12 * HOUR + 10 * 60_000;
    const first = await dispatchWaitlistDrip(ctx.db, { ...options, now: firstNow });
    assert.equal(first.invitedCount, 2);
    assert.deepEqual(sent, ['user0@example.com', 'user1@example.com']);

    sent.length = 0;
    const second = await dispatchWaitlistDrip(ctx.db, { ...options, now: firstNow + HOUR });
    assert.equal(second.attemptedCount, 0);
    assert.equal(second.invitedCount, 0);
    assert.deepEqual(sent, []);

    const third = await dispatchWaitlistDrip(ctx.db, { ...options, now: firstNow + DAY + 1 });
    assert.equal(third.attemptedCount, 2);
    assert.equal(third.invitedCount, 2);
    assert.deepEqual(sent, ['user2@example.com', 'user3@example.com']);
  });
});

test('drip skips suppressed entries under min wait and does not charge them to the daily cap', async () => {
  await withServer(async (ctx) => {
    const t0 = ctx.getNow();
    await signupAt(ctx, 'gone1@example.com', t0);
    await signupAt(ctx, 'gone2@example.com', t0 + HOUR);
    await signupAt(ctx, 'keep1@example.com', t0 + 2 * HOUR);
    await signupAt(ctx, 'keep2@example.com', t0 + 3 * HOUR);
    assert.equal(
      suppressWaitlistByEmail(ctx.db, 'gone1@example.com', 'unsubscribe', t0 + 4 * HOUR, {
        encryptionKey: TEST_ENCRYPTION_KEY,
      }),
      true,
    );
    assert.equal(
      suppressWaitlistByEmail(ctx.db, 'gone2@example.com', 'bounce', t0 + 4 * HOUR, {
        encryptionKey: TEST_ENCRYPTION_KEY,
      }),
      true,
    );
    const { sender, sent } = recordingSender();

    const result = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 10,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: t0 + 15 * HOUR,
      minWaitMs: 12 * HOUR,
      dailyCap: 2,
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    assert.equal(result.attemptedCount, 2);
    assert.equal(result.invitedCount, 2);
    assert.deepEqual(sent, ['keep1@example.com', 'keep2@example.com']);
  });
});

test('drip behavior is unchanged when minWaitMs and dailyCap are omitted', async () => {
  await withServer(async (ctx) => {
    const t0 = ctx.getNow();
    for (let i = 0; i < 27; i += 1) {
      const outcome = enqueueWaitlist(ctx.db, { email: `default${i}@example.com` }, t0, {
        encryptionKey: TEST_ENCRYPTION_KEY,
      });
      assert.equal(outcome.inserted, true);
    }
    const { sender, sent } = recordingSender();

    const result = await dispatchWaitlistDrip(ctx.db, {
      batchSize: 30,
      appOrigin: ctx.baseUrl,
      emailSender: sender,
      now: t0,
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    assert.equal(result.attemptedCount, 27);
    assert.equal(result.invitedCount, 27);
    assert.equal(sent.length, 27);
    assert.equal(getWaitlistSummary(ctx.db).pending, 0);
  });
});

test('estimatedWaitHours returns the minimum wait for an empty queue', () => {
  const db = createDatabase(':memory:');
  try {
    assert.equal(estimatedWaitHours(db), 12);
    assert.equal(estimatedWaitHours(db, { minWaitMs: 12 * HOUR, dailyCap: 25 }), 12);
    assert.equal(estimatedWaitHours(db, { minWaitMs: 6 * HOUR, dailyCap: 25 }), 6);
  } finally {
    db.close();
  }
});

test('estimatedWaitHours stays at the minimum wait when the queue fits the daily cap', () => {
  const db = createDatabase(':memory:');
  try {
    for (let i = 0; i < 4; i += 1) {
      enqueueWaitlist(db, { email: `queued${i}@example.com` }, 1_700_000_000_000 + i);
    }
    assert.equal(estimatedWaitHours(db, { minWaitMs: 12 * HOUR, dailyCap: 25 }), 12);
  } finally {
    db.close();
  }
});

test('estimatedWaitHours adds full days when the queue exceeds the daily cap', () => {
  const db = createDatabase(':memory:');
  try {
    for (let i = 0; i < 25; i += 1) {
      enqueueWaitlist(db, { email: `queued${i}@example.com` }, 1_700_000_000_000 + i);
    }
    assert.equal(estimatedWaitHours(db, { minWaitMs: 12 * HOUR, dailyCap: 25 }), 36);
    assert.equal(estimatedWaitHours(db, { minWaitMs: 6 * HOUR, dailyCap: 10 }), 54);
  } finally {
    db.close();
  }
});

test('waitlist drip env parsers apply defaults, clamps, and the hourly interval default', () => {
  assert.equal(parseDripMinWaitHours(undefined), 12);
  assert.equal(parseDripMinWaitHours(''), 12);
  assert.equal(parseDripMinWaitHours('nope'), 12);
  assert.equal(parseDripMinWaitHours('0'), 0);
  assert.equal(parseDripMinWaitHours('-5'), 0);
  assert.equal(parseDripMinWaitHours('168'), 168);
  assert.equal(parseDripMinWaitHours('1000'), 168);

  assert.equal(parseDripDailyCap(undefined), 25);
  assert.equal(parseDripDailyCap(''), 25);
  assert.equal(parseDripDailyCap('nope'), 25);
  assert.equal(parseDripDailyCap('0'), 0);
  assert.equal(parseDripDailyCap('-5'), 0);
  assert.equal(parseDripDailyCap('500'), 500);
  assert.equal(parseDripDailyCap('900'), 500);

  assert.equal(parseDripIntervalMinutes(undefined), 60);
  assert.equal(parseDripIntervalMinutes('1440'), 1440);
});
