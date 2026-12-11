/** Self-serve signup: email verification, disposable blocking, probation, privacy, and kill-switch. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { MePosts, WallPage, WallPrompt, WallUser } from '../types.ts';
import { createRootInvites, promoteUser } from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase } from './db.ts';
import { VERIFICATION_CODE_TTL_MS, type VerificationEmailMessage } from './email.ts';
import { fakePasskeys, fakeResponse, joinWithInvite } from './fakePasskeys.ts';

type Db = CreateAppOptions['db'];

interface Ctx {
  baseUrl: string;
  db: Db;
  sent: VerificationEmailMessage[];
  setNow: (ms: number) => void;
  getNow: () => number;
}

async function withServer(
  options: Omit<CreateAppOptions, 'db' | 'passkeys' | 'emailSender' | 'now'>,
  run: (ctx: Ctx) => Promise<void>,
): Promise<void> {
  const db = createDatabase(':memory:');
  const sent: VerificationEmailMessage[] = [];
  let currentNow = 1_750_000_000_000;
  const server: Server = createApp({
    db,
    now: () => currentNow,
    passkeys: fakePasskeys(),
    authRateLimit: { max: 10_000 },
    emailIpRateLimit: { max: 10_000 },
    emailRateLimit: { max: 10_000 },
    emailSender: {
      async sendVerificationEmail(message) {
        sent.push(message);
      },
    },
    ...options,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run({
      baseUrl: `http://127.0.0.1:${port}`,
      db,
      sent,
      setNow: (ms) => {
        currentNow = ms;
      },
      getNow: () => currentNow,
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
  options: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; body: T; setCookie: string | null; retryAfter: string | null }> {
  const headers: Record<string, string> = {};
  if (options.cookie) {
    headers.cookie = options.cookie;
  }
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const response = await fetch(`${ctx.baseUrl}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return {
    status: response.status,
    body: (await response.json()) as T,
    setCookie: response.headers.get('set-cookie'),
    retryAfter: response.headers.get('retry-after'),
  };
}

const typedPost = (text: string) => ({ text, anonymous: false, composeMs: 4_000, keystrokes: text.length });

async function completeSelfServeSignup(
  ctx: Ctx,
  email: string,
  displayName: string,
  credentialId: string,
  via: 'code' | 'magic' = 'code',
): Promise<{ cookie: string; user: WallUser }> {
  const start = await call<{ verificationId: string; expiresInSeconds: number }>(
    ctx,
    'POST',
    '/api/auth/signup/start',
    { body: { email } },
  );
  assert.equal(start.status, 200);
  const message = ctx.sent[ctx.sent.length - 1];
  assert.ok(message);
  assert.equal(message.to, email.toLowerCase());

  const magicToken = new URL(message.magicLink).searchParams.get('token');
  assert.ok(magicToken);

  const verify = await call<{ signupToken: string }>(ctx, 'POST', '/api/auth/signup/verify-email', {
    body: via === 'magic' ? { token: magicToken } : { verificationId: start.body.verificationId, code: message.code },
  });
  assert.equal(verify.status, 200);
  assert.ok(verify.body.signupToken);

  const opts = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/register/options', {
    body: { signupToken: verify.body.signupToken, displayName },
  });
  assert.equal(opts.status, 200);

  const done = await call<WallUser>(ctx, 'POST', '/api/auth/register/verify', {
    body: { ceremonyId: opts.body.ceremonyId, response: fakeResponse(credentialId, opts.body.options) },
  });
  assert.equal(done.status, 201);
  const cookie = (done.setCookie ?? '').split(';')[0];
  assert.ok(cookie);
  return { cookie, user: done.body };
}

test('self-serve visitor verifies email via 6-digit code and creates passkey as probationary member', async () => {
  await withServer({}, async (ctx) => {
    const email = 'NewPerson@Example.org';
    const { cookie, user } = await completeSelfServeSignup(ctx, email, 'Maya', 'cred-maya', 'code');
    assert.deepEqual(user, {
      signedIn: true,
      displayName: 'Maya',
      invitesLeft: 0,
      trustTier: 'probationary',
    });

    // Email is never exposed in /api/me, /api/wall, or /api/me/posts.
    const me = await call<WallUser>(ctx, 'GET', '/api/me', { cookie });
    assert.deepEqual(me.body, user);
    assert.ok(!JSON.stringify(me.body).toLowerCase().includes('newperson'));

    const invites = await call<{ invites: unknown[]; invitesLeft: number }>(ctx, 'GET', '/api/invites', { cookie });
    assert.equal(invites.status, 200);
    assert.deepEqual(invites.body, { invites: [], invitesLeft: 0 });

    const createInv = await call<{ error: string }>(ctx, 'POST', '/api/invites', { cookie, body: {} });
    assert.equal(createInv.status, 403);

    // Duplicate email cannot register a second self-serve account.
    const dup = await call<{ error: string }>(ctx, 'POST', '/api/auth/signup/start', {
      body: { email: 'newperson@example.org' },
    });
    assert.equal(dup.status, 409);
  });
});

test('self-serve visitor can verify email via magic link token', async () => {
  await withServer({}, async (ctx) => {
    const { user } = await completeSelfServeSignup(ctx, 'magic@example.org', 'Sam', 'cred-sam', 'magic');
    assert.equal(user.signedIn, true);
    assert.equal(user.displayName, 'Sam');
    assert.equal(user.trustTier, 'probationary');
    assert.equal(user.invitesLeft, 0);
  });
});

test('disposable email domains and malformed addresses are rejected', async () => {
  await withServer({}, async (ctx) => {
    for (const bad of ['', 'not-an-email', 'a@b', 'a@mailinator.com', 'x@sub.guerrillamail.com', 'y@YOPMAIL.COM']) {
      const res = await call<{ error: string }>(ctx, 'POST', '/api/auth/signup/start', { body: { email: bad } });
      assert.equal(res.status, 400, `expected 400 for ${bad}`);
      assert.ok(res.body.error.length > 0);
    }
    assert.equal(ctx.sent.length, 0);
  });
});

test('expired and incorrect verification codes are rejected with clear errors', async () => {
  await withServer({}, async (ctx) => {
    const start = await call<{ verificationId: string }>(ctx, 'POST', '/api/auth/signup/start', {
      body: { email: 'person@example.org' },
    });
    assert.equal(start.status, 200);
    const code = ctx.sent[0].code;
    const wrongCode = code === '000000' ? '111111' : '000000';

    const wrong = await call<{ error: string }>(ctx, 'POST', '/api/auth/signup/verify-email', {
      body: { verificationId: start.body.verificationId, code: wrongCode },
    });
    assert.equal(wrong.status, 400);
    assert.match(wrong.body.error, /not right/i);

    // Advance clock past TTL -> expired.
    ctx.setNow(ctx.getNow() + VERIFICATION_CODE_TTL_MS + 1000);
    const expired = await call<{ error: string }>(ctx, 'POST', '/api/auth/signup/verify-email', {
      body: { verificationId: start.body.verificationId, code },
    });
    assert.equal(expired.status, 400);
    assert.match(expired.body.error, /expired/i);
  });
});

test('verification email sending is rate limited per email and per IP', async () => {
  await withServer(
    {
      emailRateLimit: { max: 2, windowMs: 60_000 },
      emailIpRateLimit: { max: 3, windowMs: 60_000 },
    },
    async (ctx) => {
      assert.equal((await call(ctx, 'POST', '/api/auth/signup/start', { body: { email: 'a@example.org' } })).status, 200);
      assert.equal((await call(ctx, 'POST', '/api/auth/signup/start', { body: { email: 'a@example.org' } })).status, 200);

      // 3rd to same address hits per-email cap.
      const thirdSame = await call<{ error: string }>(ctx, 'POST', '/api/auth/signup/start', {
        body: { email: 'a@example.org' },
      });
      assert.equal(thirdSame.status, 429);
      assert.ok(Number(thirdSame.retryAfter) >= 1);

      // Different address from same IP hits per-IP cap (this is 4th request from IP).
      const fourthIp = await call<{ error: string }>(ctx, 'POST', '/api/auth/signup/start', {
        body: { email: 'b@example.org' },
      });
      assert.equal(fourthIp.status, 429);
    },
  );
});

test('probationary accounts enforce daily answer caps, prompt gate, paste checks, and auto-promote cleanly', async () => {
  const probationAgeMs = 7 * 24 * 60 * 60_000;
  await withServer({ probationaryDailyAnswerLimit: 2, probationAgeMs }, async (ctx) => {
    // Vouched member creates a prompt to answer.
    const [inviteCode] = createRootInvites(ctx.db, 1, ctx.getNow());
    const vouched = await joinWithInvite(ctx.baseUrl, inviteCode, 'Vouched');
    const createdPrompt = await call<{ prompt: WallPrompt }>(ctx, 'POST', '/api/prompts', {
      cookie: vouched.cookie,
      body: typedPost('What is a small habit that makes your week better?'),
    });
    assert.equal(createdPrompt.status, 201);
    const promptId = createdPrompt.body.prompt.id;

    // Self-serve probationary member joins.
    const newbie = await completeSelfServeSignup(ctx, 'newbie@example.org', 'Newbie', 'cred-newbie');

    // Probationary member cannot create prompts yet.
    const blockedPrompt = await call<{ error: string }>(ctx, 'POST', '/api/prompts', {
      cookie: newbie.cookie,
      body: typedPost('Can I ask a question right away?'),
    });
    assert.equal(blockedPrompt.status, 403);

    // Human-composition (paste) checks are still enforced on probationary answers.
    const pastedAnswer = await call<{ error: string }>(ctx, 'POST', `/api/prompts/${promptId}/answers`, {
      cookie: newbie.cookie,
      body: { text: 'This answer was pasted without typing enough keys.', anonymous: false, composeMs: 1000, keystrokes: 2 },
    });
    assert.equal(pastedAnswer.status, 400);

    // Up to 2 answers allowed per day.
    assert.equal(
      (await call(ctx, 'POST', `/api/prompts/${promptId}/answers`, { cookie: newbie.cookie, body: typedPost('Going for a walk before lunch.') })).status,
      201,
    );
    assert.equal(
      (await call(ctx, 'POST', `/api/prompts/${promptId}/answers`, { cookie: newbie.cookie, body: typedPost('Making tea in the afternoon.') })).status,
      201,
    );
    const thirdAnswer = await call<{ error: string }>(ctx, 'POST', `/api/prompts/${promptId}/answers`, {
      cookie: newbie.cookie,
      body: typedPost('A third answer past the daily cap.'),
    });
    assert.equal(thirdAnswer.status, 429);

    // Email is never exposed on wall or me/posts.
    const wall = await call<WallPage>(ctx, 'GET', '/api/wall');
    assert.ok(!JSON.stringify(wall.body).includes('newbie@example.org'));
    const myPosts = await call<MePosts>(ctx, 'GET', '/api/me/posts', { cookie: newbie.cookie });
    assert.ok(!JSON.stringify(myPosts.body).includes('newbie@example.org'));

    // After probation age with 0 reports, account auto-promotes to vouched with 5 invites and prompt creation.
    ctx.setNow(ctx.getNow() + probationAgeMs + 1000);
    const meAfter = await call<WallUser>(ctx, 'GET', '/api/me', { cookie: newbie.cookie });
    assert.deepEqual(meAfter.body, {
      signedIn: true,
      displayName: 'Newbie',
      invitesLeft: 5,
      trustTier: 'vouched',
    });
    const allowedPrompt = await call<{ prompt: WallPrompt }>(ctx, 'POST', '/api/prompts', {
      cookie: newbie.cookie,
      body: typedPost('Now that I am vouched, what book are you reading?'),
    });
    assert.equal(allowedPrompt.status, 201);
  });
});

test('manual promotion unlocks full privileges immediately, and kill-switch pauses self-serve while keeping invites active', async () => {
  let signupEnabled = true;
  await withServer({ selfServeSignup: () => signupEnabled }, async (ctx) => {
    assert.deepEqual((await call(ctx, 'GET', '/api/auth/signup/status')).body, { enabled: true });

    const { cookie } = await completeSelfServeSignup(ctx, 'manual@example.org', 'Pat', 'cred-pat');
    const row = ctx.db.prepare('SELECT user_id AS id FROM credentials WHERE id = ?').get('cred-pat') as { id: string };
    assert.equal(promoteUser(ctx.db, row.id), true);
    assert.equal((await call<WallUser>(ctx, 'GET', '/api/me', { cookie })).body.trustTier, 'vouched');

    // Toggle kill-switch OFF.
    signupEnabled = false;
    assert.deepEqual((await call(ctx, 'GET', '/api/auth/signup/status')).body, { enabled: false });

    const pausedStart = await call<{ error: string; code: string }>(ctx, 'POST', '/api/auth/signup/start', {
      body: { email: 'blocked@example.org' },
    });
    assert.equal(pausedStart.status, 503);
    assert.equal(pausedStart.body.code, 'SIGNUP_DISABLED');

    const pausedVerify = await call<{ error: string }>(ctx, 'POST', '/api/auth/signup/verify-email', {
      body: { verificationId: 'x', code: '123456' },
    });
    assert.equal(pausedVerify.status, 503);

    // Invite fast-track still works while self-serve signup is paused.
    const [inviteCode] = createRootInvites(ctx.db, 1, ctx.getNow());
    const invited = await joinWithInvite(ctx.baseUrl, inviteCode, 'Invited Friend');
    const me = await call<WallUser>(ctx, 'GET', '/api/me', { cookie: invited.cookie });
    assert.deepEqual(me.body, {
      signedIn: true,
      displayName: 'Invited Friend',
      invitesLeft: 5,
      trustTier: 'vouched',
    });
  });
});
