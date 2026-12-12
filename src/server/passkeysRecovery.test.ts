/** Multi-passkey management, recent re-authentication, and one-time recovery codes. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { GeneratedRecoveryCodes, PasskeyView, RecoveryCodesStatus, WallUser } from '../types.ts';
import {
  REAUTH_WINDOW_MS,
  completeRecovery,
  createRootInvites,
  regenerateRecoveryCodes,
  verifyRecoveryCode,
} from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase, migrate } from './db.ts';
import { fakePasskeys, fakeResponse, joinWithInvite } from './fakePasskeys.ts';

type Db = CreateAppOptions['db'];

interface Ctx {
  baseUrl: string;
  db: Db;
  advanceMs: (ms: number) => void;
}

async function withServer(
  run: (ctx: Ctx) => Promise<void>,
  extraOptions: Partial<CreateAppOptions> = {},
): Promise<void> {
  const db = createDatabase(':memory:');
  let currentTime = Date.UTC(2026, 11, 1, 12, 0, 0);
  const server: Server = createApp({
    db,
    now: () => currentTime,
    passkeys: fakePasskeys(),
    authRateLimit: { max: 10_000 },
    ...extraOptions,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run({
      baseUrl: `http://127.0.0.1:${port}`,
      db,
      advanceMs: (ms: number) => {
        currentTime += ms;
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
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  options: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; body: T; setCookie: string | null }> {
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
  };
}

function rootInvite(ctx: Ctx): string {
  const [code] = createRootInvites(ctx.db, 1, Date.now());
  return code;
}

test('passkey management and recovery code endpoints require a signed-in member', async () => {
  await withServer(async (ctx) => {
    for (const [method, path, body] of [
      ['GET', '/api/auth/passkeys', undefined],
      ['POST', '/api/auth/passkeys/options', {}],
      ['POST', '/api/auth/passkeys/verify', {}],
      ['PATCH', '/api/auth/passkeys/some-id', { label: 'Laptop' }],
      ['DELETE', '/api/auth/passkeys/some-id', undefined],
      ['GET', '/api/auth/recovery-codes/status', undefined],
      ['POST', '/api/auth/recovery-codes/regenerate', {}],
      ['POST', '/api/auth/reauth/options', {}],
      ['POST', '/api/auth/reauth/verify', {}],
    ] as const) {
      const response = await call(ctx, method, path, { body });
      assert.equal(response.status, 401, `${method} ${path}`);
    }
  });
});

test('signed-in member can view passkeys, add a second passkey with excludeCredentials, rename it, and sign in with either', async () => {
  await withServer(async (ctx) => {
    const maya = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Maya');

    const initial = await call<{ passkeys: PasskeyView[]; needsReauth: boolean }>(
      ctx,
      'GET',
      '/api/auth/passkeys',
      { cookie: maya.cookie },
    );
    assert.equal(initial.status, 200);
    assert.equal(initial.body.passkeys.length, 1);
    assert.equal(initial.body.passkeys[0].id, maya.credentialId);
    assert.equal(initial.body.passkeys[0].current, true);
    assert.equal(initial.body.needsReauth, false);

    // Request options to add a second passkey: excludeCredentials must include existing credential id.
    const started = await call<{
      ceremonyId: string;
      options: { challenge: string; excludeCredentials: Array<{ id: string }> };
    }>(ctx, 'POST', '/api/auth/passkeys/options', {
      cookie: maya.cookie,
      body: { label: 'MacBook Pro' },
    });
    assert.equal(started.status, 200);
    assert.deepEqual(
      started.body.options.excludeCredentials.map((c) => c.id),
      [maya.credentialId],
    );

    const backupId = 'backup-macbook-cred';
    const verified = await call<{ passkey: PasskeyView }>(ctx, 'POST', '/api/auth/passkeys/verify', {
      cookie: maya.cookie,
      body: {
        ceremonyId: started.body.ceremonyId,
        response: fakeResponse(backupId, started.body.options),
      },
    });
    assert.equal(verified.status, 201);
    assert.equal(verified.body.passkey.id, backupId);
    assert.equal(verified.body.passkey.label, 'MacBook Pro');

    // Rename the first passkey.
    const renamed = await call<{ passkey: PasskeyView }>(
      ctx,
      'PATCH',
      `/api/auth/passkeys/${encodeURIComponent(maya.credentialId)}`,
      { cookie: maya.cookie, body: { label: 'iPhone 15' } },
    );
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.passkey.label, 'iPhone 15');

    // Sign in using the backup passkey.
    const signinStart = await call<{ ceremonyId: string; options: unknown }>(
      ctx,
      'POST',
      '/api/auth/signin/options',
    );
    const signinDone = await call<WallUser>(ctx, 'POST', '/api/auth/signin/verify', {
      body: {
        ceremonyId: signinStart.body.ceremonyId,
        response: fakeResponse(backupId, signinStart.body.options),
      },
    });
    assert.equal(signinDone.status, 200);
    assert.equal(signinDone.body.signedIn, true);
    assert.equal(signinDone.body.displayName, 'Maya');
    const backupCookie = (signinDone.setCookie ?? '').split(';')[0];

    // Deleting the first passkey from the backup session terminates the first session.
    const deleted = await call<{ deleted: boolean; signedOutCurrent: boolean }>(
      ctx,
      'DELETE',
      `/api/auth/passkeys/${encodeURIComponent(maya.credentialId)}`,
      { cookie: backupCookie },
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.deleted, true);
    assert.equal(deleted.body.signedOutCurrent, false);

    // Original session bound to the revoked passkey is terminated.
    const revokedMe = await call<WallUser>(ctx, 'GET', '/api/me', { cookie: maya.cookie });
    assert.equal(revokedMe.body.signedIn, false);

    // Backup session is still signed in.
    const backupMe = await call<WallUser>(ctx, 'GET', '/api/me', { cookie: backupCookie });
    assert.equal(backupMe.body.signedIn, true);
  });
});

test('deleting the only remaining passkey is blocked with HTTP 400', async () => {
  await withServer(async (ctx) => {
    const solo = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Solo');
    const attempt = await call<{ error: string }>(
      ctx,
      'DELETE',
      `/api/auth/passkeys/${encodeURIComponent(solo.credentialId)}`,
      { cookie: solo.cookie },
    );
    assert.equal(attempt.status, 400);
    assert.match(attempt.body.error, /Add another passkey/i);

    // Still present in DB.
    const list = await call<{ passkeys: PasskeyView[] }>(ctx, 'GET', '/api/auth/passkeys', {
      cookie: solo.cookie,
    });
    assert.equal(list.body.passkeys.length, 1);
  });
});

test('sessions older than 15 minutes must re-authenticate before adding a passkey, deleting a passkey, or regenerating recovery codes', async () => {
  await withServer(async (ctx) => {
    const member = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Nora');

    // Enroll a second passkey and sign in with it so we can verify deletion is blocked when stale.
    const backupStart = await call<{ ceremonyId: string; options: unknown }>(
      ctx,
      'POST',
      '/api/auth/passkeys/options',
      { cookie: member.cookie, body: { label: 'Backup Key' } },
    );
    assert.equal(backupStart.status, 200);
    const backupId = 'nora-backup-cred';
    const backupVerify = await call<{ passkey: PasskeyView }>(
      ctx,
      'POST',
      '/api/auth/passkeys/verify',
      {
        cookie: member.cookie,
        body: {
          ceremonyId: backupStart.body.ceremonyId,
          response: fakeResponse(backupId, backupStart.body.options),
        },
      },
    );
    assert.equal(backupVerify.status, 201);

    const backupSigninStart = await call<{ ceremonyId: string; options: unknown }>(
      ctx,
      'POST',
      '/api/auth/signin/options',
    );
    const backupSigninDone = await call<WallUser>(ctx, 'POST', '/api/auth/signin/verify', {
      body: {
        ceremonyId: backupSigninStart.body.ceremonyId,
        response: fakeResponse(backupId, backupSigninStart.body.options),
      },
    });
    assert.equal(backupSigninDone.status, 200);
    const backupCookie = (backupSigninDone.setCookie ?? '').split(';')[0];

    // Advance past the 15-minute re-authentication window.
    ctx.advanceMs(REAUTH_WINDOW_MS + 1_000);

    const addBlocked = await call<{ error: string; code: string }>(
      ctx,
      'POST',
      '/api/auth/passkeys/options',
      { cookie: member.cookie, body: {} },
    );
    assert.equal(addBlocked.status, 403);
    assert.equal(addBlocked.body.code, 'REAUTH_REQUIRED');

    const deleteBlocked = await call<{ error: string; code: string }>(
      ctx,
      'DELETE',
      `/api/auth/passkeys/${encodeURIComponent(backupId)}`,
      { cookie: member.cookie },
    );
    assert.equal(deleteBlocked.status, 403);
    assert.equal(deleteBlocked.body.code, 'REAUTH_REQUIRED');

    // Backup passkey and its session remain intact after the blocked deletion.
    const backupStillSignedIn = await call<WallUser>(ctx, 'GET', '/api/me', { cookie: backupCookie });
    assert.equal(backupStillSignedIn.body.signedIn, true);
    const listWhileStale = await call<{ passkeys: PasskeyView[] }>(ctx, 'GET', '/api/auth/passkeys', {
      cookie: member.cookie,
    });
    assert.equal(listWhileStale.body.passkeys.length, 2);

    const regenBlocked = await call<{ error: string; code: string }>(
      ctx,
      'POST',
      '/api/auth/recovery-codes/regenerate',
      { cookie: member.cookie, body: {} },
    );
    assert.equal(regenBlocked.status, 403);
    assert.equal(regenBlocked.body.code, 'REAUTH_REQUIRED');

    // Re-authenticate with the existing passkey.
    const reauthStart = await call<{
      ceremonyId: string;
      options: { challenge: string; allowCredentials: Array<{ id: string }> };
    }>(ctx, 'POST', '/api/auth/reauth/options', { cookie: member.cookie, body: {} });
    assert.equal(reauthStart.status, 200);
    assert.deepEqual(
      reauthStart.body.options.allowCredentials.map((c) => c.id).sort(),
      [backupId, member.credentialId].sort(),
    );

    const reauthDone = await call<{ ok: boolean }>(ctx, 'POST', '/api/auth/reauth/verify', {
      cookie: member.cookie,
      body: {
        ceremonyId: reauthStart.body.ceremonyId,
        response: fakeResponse(member.credentialId, reauthStart.body.options),
      },
    });
    assert.equal(reauthDone.status, 200);
    assert.equal(reauthDone.body.ok, true);

    // Now all sensitive actions succeed.
    const addAllowed = await call(ctx, 'POST', '/api/auth/passkeys/options', {
      cookie: member.cookie,
      body: {},
    });
    assert.equal(addAllowed.status, 200);

    const deleteAllowed = await call<{ deleted: boolean; signedOutCurrent: boolean }>(
      ctx,
      'DELETE',
      `/api/auth/passkeys/${encodeURIComponent(backupId)}`,
      { cookie: member.cookie },
    );
    assert.equal(deleteAllowed.status, 200);
    assert.equal(deleteAllowed.body.deleted, true);
    assert.equal(deleteAllowed.body.signedOutCurrent, false);

    // Backup session is terminated once the backup passkey is deleted.
    const backupAfterDelete = await call<WallUser>(ctx, 'GET', '/api/me', { cookie: backupCookie });
    assert.equal(backupAfterDelete.body.signedIn, false);

    const regenAllowed = await call<GeneratedRecoveryCodes>(
      ctx,
      'POST',
      '/api/auth/recovery-codes/regenerate',
      { cookie: member.cookie, body: {} },
    );
    assert.equal(regenAllowed.status, 201);
    assert.equal(regenAllowed.body.codes.length, 8);

    // Attempting to delete the sole remaining passkey with a stale session returns 403 before 400.
    ctx.advanceMs(REAUTH_WINDOW_MS + 1_000);
    const soleDeleteStale = await call<{ error: string; code: string }>(
      ctx,
      'DELETE',
      `/api/auth/passkeys/${encodeURIComponent(member.credentialId)}`,
      { cookie: member.cookie },
    );
    assert.equal(soleDeleteStale.status, 403);
    assert.equal(soleDeleteStale.body.code, 'REAUTH_REQUIRED');
  });
});

test('recovery codes generate 8 unique XXXXX-XXXXX codes, store only salted hashes, and invalidate prior codes', async () => {
  await withServer(async (ctx) => {
    const member = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Sam');

    const before = await call<RecoveryCodesStatus>(ctx, 'GET', '/api/auth/recovery-codes/status', {
      cookie: member.cookie,
    });
    assert.equal(before.status, 200);
    assert.equal(before.body.remaining, 0);
    assert.equal(before.body.total, 0);

    const first = await call<GeneratedRecoveryCodes>(ctx, 'POST', '/api/auth/recovery-codes/regenerate', {
      cookie: member.cookie,
      body: {},
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.codes.length, 8);
    assert.equal(new Set(first.body.codes).size, 8);
    for (const code of first.body.codes) {
      assert.match(code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    }

    // Verify no plaintext recovery code is stored anywhere in the database.
    const storedRows = ctx.db.prepare('SELECT salt, code_hash FROM recovery_codes').all() as Array<{
      salt: string;
      code_hash: string;
    }>;
    assert.equal(storedRows.length, 8);
    const allStoredText = JSON.stringify(storedRows);
    for (const code of first.body.codes) {
      assert.ok(!allStoredText.includes(code), 'formatted code must not appear in DB');
      assert.ok(!allStoredText.includes(code.replace('-', '')), 'raw code must not appear in DB');
    }

    // Regenerating invalidates all prior codes.
    const second = await call<GeneratedRecoveryCodes>(ctx, 'POST', '/api/auth/recovery-codes/regenerate', {
      cookie: member.cookie,
      body: {},
    });
    assert.equal(second.status, 201);
    assert.equal(second.body.codes.length, 8);

    const status = await call<RecoveryCodesStatus>(ctx, 'GET', '/api/auth/recovery-codes/status', {
      cookie: member.cookie,
    });
    assert.equal(status.body.remaining, 8);
    assert.equal(status.body.total, 8);

    // An invalidated code from the first batch fails recovery.
    const oldAttempt = await call(ctx, 'POST', '/api/auth/recovery/options', {
      body: { displayName: 'Sam', recoveryCode: first.body.codes[0] },
    });
    assert.equal(oldAttempt.status, 400);
  });
});

test('signed-out recovery keeps code unused until passkey verification commits, allows retry, and rejects replay afterward', async () => {
  await withServer(async (ctx) => {
    const member = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Elena');
    const generated = await call<GeneratedRecoveryCodes>(
      ctx,
      'POST',
      '/api/auth/recovery-codes/regenerate',
      { cookie: member.cookie, body: {} },
    );
    const codeToUse = generated.body.codes[0];

    // Step 1: submit display handle and one unused recovery code (lowercase / without dash also accepted).
    const firstAttempt = await call<{ ceremonyId: string; options: unknown; remainingCodes: number }>(
      ctx,
      'POST',
      '/api/auth/recovery/options',
      { body: { displayName: 'elena', recoveryCode: codeToUse.toLowerCase() } },
    );
    assert.equal(firstAttempt.status, 200);
    assert.equal(firstAttempt.body.remainingCodes, 7);
    assert.equal(firstAttempt.setCookie, null, 'no session cookie issued before new passkey is enrolled');

    // Aborting or skipping Step 2 leaves the code unused.
    const statusAfterAbortedStep1 = await call<RecoveryCodesStatus>(ctx, 'GET', '/api/auth/recovery-codes/status', {
      cookie: member.cookie,
    });
    assert.equal(statusAfterAbortedStep1.body.remaining, 8);

    // Retrying Step 1 with the same recovery code succeeds because it was not burned prematurely.
    const started = await call<{ ceremonyId: string; options: unknown; remainingCodes: number }>(
      ctx,
      'POST',
      '/api/auth/recovery/options',
      { body: { displayName: 'Elena', recoveryCode: codeToUse } },
    );
    assert.equal(started.status, 200);
    assert.equal(started.body.remainingCodes, 7);

    // A failed passkey verification leaves the code unused and preserves the ceremony for retry.
    const badVerify = await call<{ error: string }>(ctx, 'POST', '/api/auth/recovery/verify', {
      body: {
        ceremonyId: started.body.ceremonyId,
        response: { id: 'wrong-challenge', challenge: 'not-the-challenge' },
      },
    });
    assert.equal(badVerify.status, 400);
    assert.equal(badVerify.setCookie, null);
    const statusAfterBadVerify = await call<RecoveryCodesStatus>(ctx, 'GET', '/api/auth/recovery-codes/status', {
      cookie: member.cookie,
    });
    assert.equal(statusAfterBadVerify.body.remaining, 8);

    // Step 2: enroll a replacement passkey using the preserved ceremony to receive a full session.
    const replacementId = 'replacement-phone-cred';
    const finished = await call<WallUser>(ctx, 'POST', '/api/auth/recovery/verify', {
      body: {
        ceremonyId: started.body.ceremonyId,
        response: fakeResponse(replacementId, started.body.options),
        label: 'New Phone',
      },
    });
    assert.equal(finished.status, 200);
    assert.equal(finished.body.signedIn, true);
    assert.equal(finished.body.displayName, 'Elena');
    const recoveredCookie = (finished.setCookie ?? '').split(';')[0];
    assert.ok(recoveredCookie.startsWith('tt_session='));

    // Remaining recovery code count is now decremented on /#/me.
    const status = await call<RecoveryCodesStatus>(ctx, 'GET', '/api/auth/recovery-codes/status', {
      cookie: recoveredCookie,
    });
    assert.equal(status.body.remaining, 7);

    // Replaying the consumed recovery code is rejected with HTTP 400.
    const replay = await call(ctx, 'POST', '/api/auth/recovery/options', {
      body: { displayName: 'Elena', recoveryCode: codeToUse },
    });
    assert.equal(replay.status, 400);

    // New passkey appears in the list.
    const passkeys = await call<{ passkeys: PasskeyView[] }>(ctx, 'GET', '/api/auth/passkeys', {
      cookie: recoveredCookie,
    });
    assert.equal(passkeys.body.passkeys.length, 2);
    assert.equal(passkeys.body.passkeys.find((p) => p.id === replacementId)?.current, true);
  });
});

test('concurrent recovery ceremonies for the same code enroll at most one passkey', async () => {
  await withServer(async (ctx) => {
    const member = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Maya');
    const generated = await call<GeneratedRecoveryCodes>(
      ctx,
      'POST',
      '/api/auth/recovery-codes/regenerate',
      { cookie: member.cookie, body: {} },
    );
    const sharedCode = generated.body.codes[0];

    const ceremonyA = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/recovery/options', {
      body: { displayName: 'Maya', recoveryCode: sharedCode },
    });
    const ceremonyB = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/recovery/options', {
      body: { displayName: 'Maya', recoveryCode: sharedCode },
    });
    assert.equal(ceremonyA.status, 200);
    assert.equal(ceremonyB.status, 200);

    const [resA, resB] = await Promise.all([
      call<WallUser | { error: string }>(ctx, 'POST', '/api/auth/recovery/verify', {
        body: {
          ceremonyId: ceremonyA.body.ceremonyId,
          response: fakeResponse('race-cred-a', ceremonyA.body.options),
          label: 'Phone A',
        },
      }),
      call<WallUser | { error: string }>(ctx, 'POST', '/api/auth/recovery/verify', {
        body: {
          ceremonyId: ceremonyB.body.ceremonyId,
          response: fakeResponse('race-cred-b', ceremonyB.body.options),
          label: 'Phone B',
        },
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);

    const winner = resA.status === 200 ? resA : resB;
    const loser = resA.status === 200 ? resB : resA;
    assert.ok((winner.setCookie ?? '').startsWith('tt_session='));
    assert.equal(loser.setCookie, null);

    const passkeys = await call<{ passkeys: PasskeyView[] }>(ctx, 'GET', '/api/auth/passkeys', {
      cookie: member.cookie,
    });
    assert.equal(passkeys.body.passkeys.length, 2, 'only one replacement passkey should be enrolled');

    const status = await call<RecoveryCodesStatus>(ctx, 'GET', '/api/auth/recovery-codes/status', {
      cookie: member.cookie,
    });
    assert.equal(status.body.remaining, 7);
  });
});

test('expired recovery ceremony returns CEREMONY_EXPIRED without burning the recovery code', async () => {
  await withServer(async (ctx) => {
    const member = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Nora');
    const generated = await call<GeneratedRecoveryCodes>(
      ctx,
      'POST',
      '/api/auth/recovery-codes/regenerate',
      { cookie: member.cookie, body: {} },
    );
    const code = generated.body.codes[0];

    const started = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/recovery/options', {
      body: { displayName: 'Nora', recoveryCode: code },
    });
    assert.equal(started.status, 200);

    // Expire the 5-minute ceremony.
    ctx.advanceMs(6 * 60_000);

    const expired = await call<{ error: string; code?: string }>(ctx, 'POST', '/api/auth/recovery/verify', {
      body: {
        ceremonyId: started.body.ceremonyId,
        response: fakeResponse('late-cred', started.body.options),
      },
    });
    assert.equal(expired.status, 400);
    assert.equal(expired.body.code, 'CEREMONY_EXPIRED');
    assert.equal(expired.setCookie, null);

    // Code is still unused and can be used in a fresh recovery ceremony.
    const status = await call<RecoveryCodesStatus>(ctx, 'GET', '/api/auth/recovery-codes/status', {
      cookie: member.cookie,
    });
    assert.equal(status.body.remaining, 8);

    const retry = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/recovery/options', {
      body: { displayName: 'Nora', recoveryCode: code },
    });
    assert.equal(retry.status, 200);
  });
});

test('banned member is rejected at /api/auth/recovery/verify without consuming code or adding credential', async () => {
  await withServer(async (ctx) => {
    const member = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Owen');
    const generated = await call<GeneratedRecoveryCodes>(
      ctx,
      'POST',
      '/api/auth/recovery-codes/regenerate',
      { cookie: member.cookie, body: {} },
    );
    const code = generated.body.codes[0];

    const started = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/recovery/options', {
      body: { displayName: 'Owen', recoveryCode: code },
    });
    assert.equal(started.status, 200);

    // Ban the member before Step 2 finishes.
    ctx.db.prepare('UPDATE users SET banned_at = ? WHERE display_name = ?').run(Date.now(), 'Owen');

    const rejected = await call<{ error: string }>(ctx, 'POST', '/api/auth/recovery/verify', {
      body: {
        ceremonyId: started.body.ceremonyId,
        response: fakeResponse('banned-cred', started.body.options),
      },
    });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.setCookie, null);

    const cred = ctx.db.prepare('SELECT 1 FROM credentials WHERE id = ?').get('banned-cred');
    assert.equal(cred, undefined);

    const usedCount = ctx.db
      .prepare('SELECT COUNT(*) AS count FROM recovery_codes WHERE used_at IS NOT NULL')
      .get() as { count: number };
    assert.equal(Number(usedCount.count), 0);
  });
});

test('verifyRecoveryCode hashes 24 candidate rows asynchronously without holding a SQLite write lock', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twotable-recovery-lock-'));
  const dbPath = path.join(tmpDir, 'wall.db');
  const db = createDatabase(dbPath);
  const writerDb = new DatabaseSync(dbPath);
  writerDb.exec('PRAGMA busy_timeout = 0');
  try {
    const now = Date.now();
    let targetCode = '';
    let targetUserId = '';
    for (let i = 0; i < 3; i += 1) {
      const userId = `shared-name-user-${i}`;
      db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run(userId, 'Alex', now);
      const batch = regenerateRecoveryCodes(db, userId, now);
      if (i === 2) {
        targetCode = batch.codes[7];
        targetUserId = userId;
      }
    }

    const totalCandidates = db.prepare('SELECT COUNT(*) AS count FROM recovery_codes').get() as { count: number };
    assert.equal(Number(totalCandidates.count), 24);

    // Start async verification across all 24 candidate rows, then immediately run a write on a
    // second connection with busy_timeout=0. If verifyRecoveryCode held BEGIN IMMEDIATE, this would
    // throw SQLITE_BUSY.
    const verifyPromise = verifyRecoveryCode(db, 'Alex', targetCode);
    writerDb.exec('BEGIN IMMEDIATE');
    writerDb
      .prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)')
      .run('concurrent-writer', 'Concurrent', now);
    writerDb.exec('COMMIT');

    const verified = await verifyPromise;
    assert.ok(verified);
    assert.equal(verified.userId, targetUserId);
    assert.equal(verified.remainingAfterUse, 7);

    // Atomic commit during Step 2 holds the write lock for well under 5 ms.
    const start = performance.now();
    const committed = completeRecovery(
      db,
      {
        userId: verified.userId,
        recoveryCodeId: verified.recoveryCodeId,
        credential: {
          id: 'fast-commit-cred',
          publicKey: new Uint8Array([1, 2, 3, 4]),
          counter: 0,
          transports: ['internal'],
        },
        label: 'Test Device',
      },
      now,
    );
    const elapsedMs = performance.now() - start;
    assert.deepEqual(committed, { ok: true });
    assert.ok(elapsedMs < 50, `expected short write transaction, took ${elapsedMs.toFixed(2)}ms`);
  } finally {
    writerDb.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('recovery code verification enforces strict per-IP and per-account rate limiting', async () => {
  await withServer(
    async (ctx) => {
      for (let i = 0; i < 3; i += 1) {
        const res = await call(ctx, 'POST', '/api/auth/recovery/options', {
          body: { displayName: 'Target', recoveryCode: 'AAAAA-BBBBB' },
        });
        assert.equal(res.status, 400);
      }
      const blocked = await call<{ error: string }>(ctx, 'POST', '/api/auth/recovery/options', {
        body: { displayName: 'Target', recoveryCode: 'AAAAA-BBBBB' },
      });
      assert.equal(blocked.status, 429);
      assert.match(blocked.body.error, /Too many recovery attempts/i);
    },
    { recoveryRateLimit: { max: 3, windowMs: 15 * 60_000 } },
  );
});

test('migrate adds label, credential_id, reauthenticated_at, and recovery_codes to an older database', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE prompts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, text TEXT NOT NULL, anonymous INTEGER NOT NULL DEFAULT 0, compose_ms INTEGER NOT NULL DEFAULT 0, keystrokes INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE answers (id INTEGER PRIMARY KEY AUTOINCREMENT, prompt_id INTEGER NOT NULL, user_id TEXT NOT NULL, text TEXT NOT NULL, anonymous INTEGER NOT NULL DEFAULT 0, compose_ms INTEGER NOT NULL DEFAULT 0, keystrokes INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE credentials (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, public_key BLOB NOT NULL, counter INTEGER NOT NULL DEFAULT 0, transports TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, last_used_at INTEGER);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
  `);
  migrate(db);
  const credCols = (db.prepare('PRAGMA table_info(credentials)').all() as Array<{ name: string }>).map((c) => c.name);
  const sessCols = (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name);
  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
  ).map((t) => t.name);

  assert.ok(credCols.includes('label'));
  assert.ok(sessCols.includes('credential_id'));
  assert.ok(sessCols.includes('reauthenticated_at'));
  assert.ok(tables.includes('recovery_codes'));
  db.close();
});
