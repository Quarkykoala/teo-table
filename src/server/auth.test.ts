/** Invite-only membership with passkeys: who can join, sign in, write, and what a ban does. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { InviteView, WallUser } from '../types.ts';
import { banUser, createRootInvites, inviteBranch, unbanUser } from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, fakeResponse, joinWithInvite } from './fakePasskeys.ts';
import { SEED_AUTHOR_ID } from './seed.ts';

type Db = CreateAppOptions['db'];

interface Ctx {
  baseUrl: string;
  db: Db;
}

async function withServer(run: (ctx: Ctx) => Promise<void>): Promise<void> {
  const db = createDatabase(':memory:');
  const server: Server = createApp({ db, passkeys: fakePasskeys(), authRateLimit: { max: 10_000 } }).listen(
    0,
    '127.0.0.1',
  );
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
  return { status: response.status, body: (await response.json()) as T, setCookie: response.headers.get('set-cookie') };
}

function rootInvite(ctx: Ctx): string {
  const [code] = createRootInvites(ctx.db, 1, Date.now());
  return code;
}

function userIdOf(ctx: Ctx, credentialId: string): string {
  return (ctx.db.prepare('SELECT user_id AS id FROM credentials WHERE id = ?').get(credentialId) as { id: string }).id;
}

const typedPost = (text: string) => ({ text, anonymous: false, composeMs: 4_000, keystrokes: text.length });

test('readers can read but every write needs a signed-in member', async () => {
  await withServer(async (ctx) => {
    assert.equal((await call(ctx, 'GET', '/api/wall')).status, 200);
    for (const [method, path, body] of [
      ['POST', '/api/prompts', typedPost('Can a reader post this?')],
      ['POST', '/api/prompts/1/answers', typedPost('Can a reader answer?')],
      ['POST', '/api/reports', { itemType: 'prompt', itemId: 1 }],
      ['POST', '/api/me', { displayName: 'Reader' }],
      ['POST', '/api/invites', {}],
      ['GET', '/api/invites', undefined],
      ['GET', '/api/me/posts', undefined],
    ] as const) {
      const response = await call<{ error: string }>(ctx, method, path, { body });
      assert.equal(response.status, 401, `${method} ${path}`);
      assert.match(response.body.error, /invite-only/);
    }
  });
});

test('an invite gets exactly one person in, even when two race for it', async () => {
  await withServer(async (ctx) => {
    const code = rootInvite(ctx);
    assert.deepEqual((await call(ctx, 'GET', `/api/invites/${code}`)).body, { valid: true, inviterName: null });
    // Lower case and dashes are forgiven: people retype codes from phones.
    const loose = `${code.slice(0, 5).toLowerCase()}-${code.slice(5)}`;
    assert.equal((await call(ctx, 'GET', `/api/invites/${loose}`)).body.valid, true);

    const first = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/register/options', {
      body: { inviteCode: code, displayName: 'First', adult: true, acceptTerms: true },
    });
    const second = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/register/options', {
      body: { inviteCode: code, displayName: 'Second', adult: true, acceptTerms: true },
    });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);

    const firstDone = await call<WallUser>(ctx, 'POST', '/api/auth/register/verify', {
      body: { ceremonyId: first.body.ceremonyId, response: fakeResponse('race-1', first.body.options) },
    });
    assert.equal(firstDone.status, 201);
    assert.deepEqual(firstDone.body, { signedIn: true, displayName: 'First', invitesLeft: 5, needsAgreement: false });

    const secondDone = await call<{ error: string }>(ctx, 'POST', '/api/auth/register/verify', {
      body: { ceremonyId: second.body.ceremonyId, response: fakeResponse('race-2', second.body.options) },
    });
    assert.equal(secondDone.status, 409);

    assert.equal((await call(ctx, 'GET', `/api/invites/${code}`)).body.valid, false);
    const again = await call<{ error: string }>(ctx, 'POST', '/api/auth/register/options', {
      body: { inviteCode: code, displayName: 'Third', adult: true, acceptTerms: true },
    });
    assert.equal(again.status, 400);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM credentials').get()?.n, 1);
  });
});

test('joining needs a real invite, a name, and a passkey answering this challenge', async () => {
  await withServer(async (ctx) => {
    for (const inviteCode of [undefined, '', 'nope', 'ABCDEFGHJK', 12345]) {
      const response = await call(ctx, 'POST', '/api/auth/register/options', {
        body: { inviteCode, displayName: 'Someone', adult: true, acceptTerms: true },
      });
      assert.equal(response.status, 400, String(inviteCode));
    }
    const code = rootInvite(ctx);
    const noName = await call(ctx, 'POST', '/api/auth/register/options', { body: { inviteCode: code, displayName: ' ', adult: true, acceptTerms: true } });
    assert.equal(noName.status, 400);

    const started = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/register/options', {
      body: { inviteCode: code, displayName: 'Careful', adult: true, acceptTerms: true },
    });
    const forged = await call(ctx, 'POST', '/api/auth/register/verify', {
      body: { ceremonyId: started.body.ceremonyId, response: { id: 'x', challenge: 'not-the-challenge' } },
    });
    assert.equal(forged.status, 400);
    // A failed attempt used up that ceremony; the invite itself is still good.
    const replay = await call(ctx, 'POST', '/api/auth/register/verify', {
      body: { ceremonyId: started.body.ceremonyId, response: fakeResponse('x', started.body.options) },
    });
    assert.equal(replay.status, 400);
    assert.equal((await call(ctx, 'GET', `/api/invites/${code}`)).body.valid, true);
  });
});

test('members get five ready-made codes, see who joined, and the invite tree is recorded', async () => {
  await withServer(async (ctx) => {
    const ada = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Ada');
    type Listing = { invites: InviteView[]; invitesLeft: number };

    // Opening the list makes all five codes at once, ready to share.
    const first = await call<Listing>(ctx, 'GET', '/api/invites', { cookie: ada.cookie });
    assert.equal(first.status, 200);
    assert.equal(first.body.invites.length, 5);
    assert.equal(first.body.invitesLeft, 5, 'made is not used: all five can still be shared');
    const codes = first.body.invites.map((invite) => invite.code);
    assert.equal(new Set(codes).size, 5);

    // Opening it again shows the same codes and never makes more.
    const again = await call<Listing>(ctx, 'GET', '/api/invites', { cookie: ada.cookie });
    assert.deepEqual(
      again.body.invites.map((invite) => invite.code),
      codes,
    );
    const sixth = await call<{ error: string }>(ctx, 'POST', '/api/invites', { cookie: ada.cookie });
    assert.equal(sixth.status, 403);

    assert.deepEqual((await call(ctx, 'GET', `/api/invites/${codes[0]}`)).body, { valid: true, inviterName: 'Ada' });
    // A code typed by hand, lower case with a dash, works the same as the link.
    const typed = `${codes[0].slice(0, 5)}-${codes[0].slice(5)}`.toLowerCase();
    const grace = await joinWithInvite(ctx.baseUrl, typed, 'Grace');

    const listed = await call<Listing>(ctx, 'GET', '/api/invites', { cookie: ada.cookie });
    assert.equal(listed.body.invites.length, 5);
    const used = listed.body.invites.find((invite) => invite.code === codes[0]);
    assert.equal(used?.joinedName, 'Grace');
    assert.ok(used?.joinedAt);
    assert.equal(listed.body.invitesLeft, 4);
    assert.equal((await call<{ invitesLeft: number }>(ctx, 'GET', '/api/me', { cookie: ada.cookie })).body.invitesLeft, 4);
    assert.equal(listed.body.invites.filter((invite) => invite.joinedName === null).length, 4);

    const adaId = userIdOf(ctx, ada.credentialId);
    const graceId = userIdOf(ctx, grace.credentialId);
    assert.deepEqual(inviteBranch(ctx.db, adaId), [graceId]);
  });
});

test('signing out, then back in with the passkey', async () => {
  await withServer(async (ctx) => {
    const ada = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Ada');
    const out = await call(ctx, 'POST', '/api/auth/signout', { cookie: ada.cookie });
    assert.match(out.setCookie ?? '', /Max-Age=0/);
    assert.equal((await call<WallUser>(ctx, 'GET', '/api/me', { cookie: ada.cookie })).body.signedIn, false);

    const started = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/signin/options');
    const unknown = await call<{ error: string }>(ctx, 'POST', '/api/auth/signin/verify', {
      body: { ceremonyId: started.body.ceremonyId, response: fakeResponse('never-registered', started.body.options) },
    });
    assert.equal(unknown.status, 401);
    assert.match(unknown.body.error, /invite/);

    const again = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/signin/options');
    const wrongChallenge = await call(ctx, 'POST', '/api/auth/signin/verify', {
      body: { ceremonyId: again.body.ceremonyId, response: { id: ada.credentialId, challenge: 'stale' } },
    });
    assert.equal(wrongChallenge.status, 401);

    const fresh = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/signin/options');
    const signedIn = await call<WallUser>(ctx, 'POST', '/api/auth/signin/verify', {
      body: { ceremonyId: fresh.body.ceremonyId, response: fakeResponse(ada.credentialId, fresh.body.options) },
    });
    assert.equal(signedIn.status, 200);
    assert.deepEqual(signedIn.body, { signedIn: true, displayName: 'Ada', invitesLeft: 5, needsAgreement: false });
    const cookie = (signedIn.setCookie ?? '').split(';')[0];
    const posted = await call(ctx, 'POST', '/api/prompts', { cookie, body: typedPost('Back again, who missed me?') });
    assert.equal(posted.status, 201);

    // The same ceremony cannot be replayed.
    const replay = await call(ctx, 'POST', '/api/auth/signin/verify', {
      body: { ceremonyId: fresh.body.ceremonyId, response: fakeResponse(ada.credentialId, fresh.body.options) },
    });
    assert.equal(replay.status, 400);
  });
});

test('a ban signs someone out, blocks their passkey, and kills their unused invites', async () => {
  await withServer(async (ctx) => {
    const mallory = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Mallory');
    const invite = await call<{ code: string }>(ctx, 'POST', '/api/invites', { cookie: mallory.cookie });
    const posted = await call(ctx, 'POST', '/api/prompts', { cookie: mallory.cookie, body: typedPost('Before the ban?') });
    assert.equal(posted.status, 201);

    const malloryId = userIdOf(ctx, mallory.credentialId);
    assert.equal(banUser(ctx.db, malloryId, Date.now()), true);

    const after = await call(ctx, 'POST', '/api/prompts', { cookie: mallory.cookie, body: typedPost('After the ban?') });
    assert.equal(after.status, 401);
    assert.equal((await call<WallUser>(ctx, 'GET', '/api/me', { cookie: mallory.cookie })).body.signedIn, false);

    const started = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/signin/options');
    const signin = await call(ctx, 'POST', '/api/auth/signin/verify', {
      body: { ceremonyId: started.body.ceremonyId, response: fakeResponse(mallory.credentialId, started.body.options) },
    });
    assert.equal(signin.status, 401);

    assert.equal((await call(ctx, 'GET', `/api/invites/${invite.body.code}`)).body.valid, false);
    await assert.rejects(joinWithInvite(ctx.baseUrl, invite.body.code, 'Sockpuppet'));

    assert.equal(unbanUser(ctx.db, malloryId), true);
    assert.equal((await call(ctx, 'GET', `/api/invites/${invite.body.code}`)).body.valid, true);
  });
});

test('someone who posted before invites keeps their posts when they join', async () => {
  await withServer(async (ctx) => {
    const legacyId = '0b6c3c1e-5a8f-4f5e-9c43-2c6f1f2d9a10';
    ctx.db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, NULL, ?)').run(legacyId, Date.now());
    ctx.db
      .prepare('INSERT INTO prompts (user_id, text, anonymous, compose_ms, keystrokes, created_at) VALUES (?, ?, 0, 1000, 20, ?)')
      .run(legacyId, 'An early question from before?', Date.now());

    const joined = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Early Bird', `wall_uid=${legacyId}`);
    assert.equal(userIdOf(ctx, joined.credentialId), legacyId);
    const posts = await call<{ prompts: Array<{ text: string; author: string }> }>(ctx, 'GET', '/api/me/posts', {
      cookie: joined.cookie,
    });
    assert.deepEqual(
      posts.body.prompts.map((prompt) => [prompt.text, prompt.author]),
      [['An early question from before?', 'Early Bird']],
    );

    // That identity is now a passkey account: the old cookie cannot be claimed twice.
    const other = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Copycat', `wall_uid=${legacyId}`);
    assert.notEqual(userIdOf(ctx, other.credentialId), legacyId);

    // Nobody can claim the seed author.
    ctx.db.prepare('INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run(SEED_AUTHOR_ID, 'TwoTable', 0);
    const seed = await joinWithInvite(ctx.baseUrl, rootInvite(ctx), 'Imposter', `wall_uid=${SEED_AUTHOR_ID}`);
    assert.notEqual(userIdOf(ctx, seed.credentialId), SEED_AUTHOR_ID);
  });
});

test('one passkey cannot be registered twice', async () => {
  await withServer(async (ctx) => {
    const code = rootInvite(ctx);
    const started = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/register/options', {
      body: { inviteCode: code, displayName: 'Once', adult: true, acceptTerms: true },
    });
    await call(ctx, 'POST', '/api/auth/register/verify', {
      body: { ceremonyId: started.body.ceremonyId, response: fakeResponse('same-key', started.body.options) },
    });
    const code2 = rootInvite(ctx);
    const again = await call<{ ceremonyId: string; options: unknown }>(ctx, 'POST', '/api/auth/register/options', {
      body: { inviteCode: code2, displayName: 'Twice', adult: true, acceptTerms: true },
    });
    const dup = await call(ctx, 'POST', '/api/auth/register/verify', {
      body: { ceremonyId: again.body.ceremonyId, response: fakeResponse('same-key', again.body.options) },
    });
    assert.equal(dup.status, 409);
    assert.equal((await call(ctx, 'GET', `/api/invites/${code2}`)).body.valid, true, 'second invite not spent');
  });
});
