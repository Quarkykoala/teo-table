/**
 * Guest trial answers: human-composition validation, instant passkey handoff,
 * moderator-reviewed admission, atomic publishing, and per-IP/device 429 cooldowns.
 */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type {
  InviteLookup,
  JoinResult,
  TrialAnswerResponse,
  WallPage,
} from '../types.ts';
import { createRootInvites } from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase, seedIfEmpty } from './db.ts';
import { fakePasskeys, fakeResponse, joinWithInvite } from './fakePasskeys.ts';
import {
  approveTrialAnswer,
  listPendingTrialAnswers,
  rejectTrialAnswer,
  type TrialEmailMessage,
} from './trialAnswers.ts';

type Db = CreateAppOptions['db'];

interface Ctx {
  baseUrl: string;
  db: Db;
}

async function withServer(
  options: Omit<CreateAppOptions, 'db'>,
  run: (ctx: Ctx) => Promise<void>,
): Promise<void> {
  const db = createDatabase(':memory:');
  seedIfEmpty(db);
  const server: Server = createApp({
    db,
    passkeys: fakePasskeys(),
    authRateLimit: { max: 10_000 },
    ...options,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run({ baseUrl: `http://127.0.0.1:${port}`, db });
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
): Promise<{ status: number; body: T; headers: Headers }> {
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
    headers: response.headers,
  };
}

function firstPromptId(db: Db): number {
  const row = db.prepare('SELECT id FROM prompts ORDER BY id DESC LIMIT 1').get() as { id: number };
  return Number(row.id);
}

function validTrialPayload(promptId: number, overrides: Record<string, unknown> = {}) {
  const text = 'A neighbor left a thermos of hot soup on my porch when I had the flu.';
  return {
    promptId,
    text,
    displayName: 'Maya',
    anonymous: false,
    composeMs: 8_500,
    keystrokes: text.length,
    spokenMs: 0,
    spokenChars: 0,
    ...overrides,
  };
}

test('rejects trial answers that fail server-side human-composition heuristics', async () => {
  await withServer({ trialRateLimit: { max: 100, windowMs: 60_000 } }, async (ctx) => {
    const promptId = firstPromptId(ctx.db);

    // Too fast (scripted instant submit)
    const tooFast = await call<{ error: string }>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, { composeMs: 250 }),
    });
    assert.equal(tooFast.status, 400);
    assert.match(tooFast.body.error, /own words/i);

    // Pasted text (zero keystrokes and zero speech)
    const pasted = await call<{ error: string }>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, { keystrokes: 0, spokenMs: 0, spokenChars: 0 }),
    });
    assert.equal(pasted.status, 400);

    // Too few keystrokes for text length (<50%)
    const halfPasted = await call<{ error: string }>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, { keystrokes: 5 }),
    });
    assert.equal(halfPasted.status, 400);

    // Claimed speech without enough spokenMs
    const fakeSpeech = await call<{ error: string }>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, { keystrokes: 0, spokenMs: 100, spokenChars: 65 }),
    });
    assert.equal(fakeSpeech.status, 400);

    // Legitimate spoken answer with plausible spokenMs is accepted
    const realSpeech = await call<TrialAnswerResponse>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, {
        keystrokes: 0,
        composeMs: 5_000,
        spokenMs: 5_000,
        spokenChars: 65,
      }),
    });
    assert.equal(realSpeech.status, 201);
    assert.equal(realSpeech.body.mode, 'instant');
  });
});

test('instant-handoff mode keeps trial answer hidden until passkey registration, then publishes atomically', async () => {
  await withServer({ trialAdmissionMode: 'instant' }, async (ctx) => {
    const promptId = firstPromptId(ctx.db);
    const config = await call<{ mode: string }>(ctx, 'GET', '/api/trial-config');
    assert.equal(config.status, 200);
    assert.equal(config.body.mode, 'instant');

    const trialRes = await call<TrialAnswerResponse>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId),
    });
    assert.equal(trialRes.status, 201);
    assert.equal(trialRes.body.mode, 'instant');
    const token = trialRes.body.registrationToken;
    assert.ok(token.length >= 32);

    // Must NOT appear on /api/wall before passkey registration finishes
    const wallBefore = await call<WallPage>(ctx, 'GET', '/api/wall');
    const promptBefore = wallBefore.body.prompts.find((p) => p.id === promptId);
    assert.equal(promptBefore?.answers.length, 0);

    // Start WebAuthn registration with trialToken
    const started = await call<{ ceremonyId: string; options: unknown }>(
      ctx,
      'POST',
      '/api/auth/register/options',
      { body: { trialToken: token } },
    );
    assert.equal(started.status, 200);

    // Complete WebAuthn registration
    const finished = await call<JoinResult>(ctx, 'POST', '/api/auth/register/verify', {
      body: {
        ceremonyId: started.body.ceremonyId,
        response: fakeResponse('trial-passkey-1', started.body.options),
      },
    });
    assert.equal(finished.status, 201);
    assert.equal(finished.body.signedIn, true);
    assert.equal(finished.body.displayName, 'Maya');
    assert.equal(finished.body.publishedPromptId, promptId);
    assert.equal(finished.body.publishedAnswer?.author, 'Maya');
    assert.match(finished.headers.get('set-cookie') ?? '', /^tt_session=/);

    // Now the trial answer appears on /api/wall under the target prompt
    const wallAfter = await call<WallPage>(ctx, 'GET', '/api/wall');
    const promptAfter = wallAfter.body.prompts.find((p) => p.id === promptId);
    assert.equal(promptAfter?.answers.length, 1);
    assert.equal(promptAfter?.answers[0].author, 'Maya');

    // Token is single-use and cannot be replayed
    const replay = await call<{ error: string }>(ctx, 'POST', '/api/auth/register/options', {
      body: { trialToken: token },
    });
    assert.equal(replay.status, 400);
  });
});

test('review-queue mode holds answer until approved, emails /join/:code, and publishes atomically on redemption', async () => {
  await withServer({ trialAdmissionMode: 'review' }, async (ctx) => {
    const promptId = firstPromptId(ctx.db);
    const config = await call<{ mode: string }>(ctx, 'GET', '/api/trial-config');
    assert.equal(config.body.mode, 'review');

    // Missing email is rejected in review mode
    const noEmail = await call<{ error: string }>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId),
    });
    assert.equal(noEmail.status, 400);

    // Valid submission with email is queued
    const queued = await call<TrialAnswerResponse>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, { displayName: 'Elena', email: 'elena@example.com' }),
    });
    assert.equal(queued.status, 201);
    assert.equal(queued.body.mode, 'review');

    // Hidden from /api/wall before approval
    const wallBefore = await call<WallPage>(ctx, 'GET', '/api/wall');
    assert.equal(wallBefore.body.prompts.find((p) => p.id === promptId)?.answers.length, 0);

    // Appears in moderation queue
    const pending = listPendingTrialAnswers(ctx.db);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].id, queued.body.trialId);
    assert.equal(pending[0].email, 'elena@example.com');

    // Moderator approves and email callback receives the single-use /join/:code link
    const sentEmails: TrialEmailMessage[] = [];
    const approved = await approveTrialAnswer(
      ctx.db,
      queued.body.trialId,
      Date.now(),
      'https://curiousdates.com',
      (msg) => {
        sentEmails.push(msg);
      },
    );
    assert.ok(approved);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, 'elena@example.com');
    assert.equal(sentEmails[0].joinUrl, `https://curiousdates.com/join/${approved.inviteCode}`);

    // Still hidden from /api/wall until visitor completes passkey registration
    const wallApproved = await call<WallPage>(ctx, 'GET', '/api/wall');
    assert.equal(wallApproved.body.prompts.find((p) => p.id === promptId)?.answers.length, 0);

    // GET /api/invites/:code includes the trialAnswer preview
    const lookup = await call<InviteLookup>(ctx, 'GET', `/api/invites/${approved.inviteCode}`);
    assert.equal(lookup.status, 200);
    assert.equal(lookup.body.valid, true);
    assert.equal(lookup.body.trialAnswer?.displayName, 'Elena');
    assert.equal(lookup.body.trialAnswer?.promptId, promptId);

    // Visitor redeems the /join/:code link with a passkey -> answer publishes atomically
    const started = await call<{ ceremonyId: string; options: unknown }>(
      ctx,
      'POST',
      '/api/auth/register/options',
      { body: { inviteCode: approved.inviteCode, displayName: 'Elena' } },
    );
    assert.equal(started.status, 200);
    const joined = await call<JoinResult>(ctx, 'POST', '/api/auth/register/verify', {
      body: {
        ceremonyId: started.body.ceremonyId,
        response: fakeResponse('review-passkey-1', started.body.options),
      },
    });
    assert.equal(joined.status, 201);
    assert.equal(joined.body.signedIn, true);
    assert.equal(joined.body.publishedPromptId, promptId);
    assert.equal(joined.body.publishedAnswer?.author, 'Elena');

    const wallAfter = await call<WallPage>(ctx, 'GET', '/api/wall');
    const promptAfter = wallAfter.body.prompts.find((p) => p.id === promptId);
    assert.equal(promptAfter?.answers.length, 1);
    assert.equal(promptAfter?.answers[0].author, 'Elena');
  });
});

test('passkey-unsupported fallback (preferReview) queues in review mode even when server defaults to instant', async () => {
  await withServer({ trialAdmissionMode: 'instant' }, async (ctx) => {
    const promptId = firstPromptId(ctx.db);
    const res = await call<TrialAnswerResponse>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, {
        preferReview: true,
        email: 'fallback@example.com',
      }),
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.mode, 'review');

    // Moderator can reject pending trial answers
    assert.equal(rejectTrialAnswer(ctx.db, res.body.trialId, Date.now()), true);
    assert.equal(listPendingTrialAnswers(ctx.db).length, 0);
  });
});

test('repeated trial submissions from the same IP within the cooldown window return 429', async () => {
  let clock = 1_700_000_000_000;
  await withServer({ now: () => clock }, async (ctx) => {
    const promptId = firstPromptId(ctx.db);

    const first = await call<TrialAnswerResponse>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, { deviceId: 'device-alpha-1234' }),
    });
    assert.equal(first.status, 201);

    const second = await call<{ error: string }>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, { deviceId: 'device-beta-5678' }),
    });
    assert.equal(second.status, 429);
    assert.ok(Number(second.headers.get('retry-after')) >= 1);
    assert.match(second.body.error, /already submitted/i);

    // After 24h cooldown passes, a new submission succeeds
    clock += 24 * 60 * 60_000 + 1_000;
    const third = await call<TrialAnswerResponse>(ctx, 'POST', '/api/trial-answers', {
      body: validTrialPayload(promptId, { deviceId: 'device-beta-5678' }),
    });
    assert.equal(third.status, 201);
  });
});

test('signed-in members cannot submit trial answers and unauthenticated visitors still cannot post top-level prompts', async () => {
  await withServer({}, async (ctx) => {
    const promptId = firstPromptId(ctx.db);

    // Unauthenticated top-level prompt creation remains blocked
    const guestPrompt = await call<{ error: string }>(ctx, 'POST', '/api/prompts', {
      body: { text: 'Can a guest post a prompt?', anonymous: false, composeMs: 4_000, keystrokes: 26 },
    });
    assert.equal(guestPrompt.status, 401);

    // Signed-in member gets 400 on /api/trial-answers
    const [code] = createRootInvites(ctx.db, 1, Date.now());
    const member = await joinWithInvite(ctx.baseUrl, code, 'Member');
    const res = await call<{ error: string }>(ctx, 'POST', '/api/trial-answers', {
      cookie: member.cookie,
      body: validTrialPayload(promptId),
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /already signed in/i);
  });
});
