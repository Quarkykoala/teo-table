import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { TERMS_VERSION } from '../legal.ts';
import { canClaimLegacyUser, createRootInvites, REAUTH_WINDOW_MS } from './accounts.ts';
import { createApp } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, fakeResponse, joinWithInvite } from './fakePasskeys.ts';
import { REPORTED_CONTENT_RETENTION_MS, runRetention, TABLE_RETENTION_MS } from './retention.ts';
import {
  decryptWaitlistEmail,
  encryptPlainWaitlistEntries,
  enqueueWaitlist,
  scrubOldWaitlistEntries,
  suppressWaitlistByEmail,
  WAITLIST_DONE_RETENTION_MS,
  WAITLIST_PENDING_RETENTION_MS,
} from './waitlist.ts';

const BASE = 1_800_000_000_000;
const DAY = 24 * 60 * 60_000;

type Reply = { status: number; body: any; cookie: string | null };
interface Member {
  id: string;
  credentialId: string;
  call: (method: string, path: string, body?: unknown) => Promise<Reply>;
}
interface Ctx {
  db: DatabaseSync;
  baseUrl: string;
  now: () => number;
  advance: (ms: number) => void;
  member: (name: string) => Promise<Member>;
}

async function call(baseUrl: string, cookie: string | null, method: string, path: string, body?: unknown): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, cookie: response.headers.get('set-cookie') };
}

async function withServer(run: (ctx: Ctx) => Promise<void>): Promise<void> {
  let time = BASE;
  const db = createDatabase(':memory:');
  const many = { max: 100_000 };
  const server = createApp({
    db,
    now: () => time,
    passkeys: fakePasskeys(),
    rateLimit: many,
    ipRateLimit: many,
    reportRateLimit: many,
    authRateLimit: many,
    operator: { name: 'Test Operator', contactEmail: 'privacy@example.com' },
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run({
      db,
      baseUrl,
      now: () => time,
      advance: (ms) => {
        time += ms;
      },
      member: async (name) => {
        const joined = await joinWithInvite(baseUrl, createRootInvites(db, 1, time)[0], name);
        const row = db.prepare('SELECT user_id AS id FROM credentials WHERE id = ?').get(joined.credentialId) as { id: string };
        const member: Member = {
          id: row.id,
          credentialId: joined.credentialId,
          call: (method, path, body) => call(baseUrl, joined.cookie, method, path, body),
        };
        assert.equal((await member.call('POST', '/api/me', { country: 'IN' })).status, 200);
        return member;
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

const post = (text: string) => ({ text, anonymous: false, composeMs: 4_000, keystrokes: text.length });
const line = (body: string) => ({ body, composeMs: 4_000, keystrokes: body.length });
const countOf = (db: DatabaseSync, sql: string, ...params: Array<string | number>): number =>
  Number((db.prepare(sql).get(...params) as { n: number }).n);

async function reveal(ctx: Ctx, a: Member, b: Member): Promise<string> {
  ctx.advance(1_000);
  await a.call('POST', '/api/tables/join');
  const seated = await b.call('POST', '/api/tables/join');
  assert.equal(seated.body.status, 'seated');
  const id = seated.body.table.id as string;
  assert.equal((await a.call('POST', `/api/tables/${id}/answer`, line('Asha secret answer about rain'))).status, 200);
  assert.equal((await b.call('POST', `/api/tables/${id}/answer`, line('Ben private answer about trains'))).status, 200);
  return id;
}

async function openRoom(ctx: Ctx, a: Member, b: Member): Promise<{ tableId: string; roomId: string }> {
  const tableId = await reveal(ctx, a, b);
  await a.call('POST', `/api/tables/${tableId}/room`, { decision: 'yes' });
  const opened = await b.call('POST', `/api/tables/${tableId}/room`, { decision: 'yes' });
  assert.equal(opened.body.invite.state, 'opened');
  const roomId = opened.body.invite.roomId as string;
  assert.equal((await a.call('POST', `/api/rooms/${roomId}/messages`, line('Asha message in the room'))).status, 200);
  assert.equal((await b.call('POST', `/api/rooms/${roomId}/messages`, line('Ben message in the room'))).status, 200);
  return { tableId, roomId };
}

test('joining needs both the 18+ tick and the terms tick', async () => {
  await withServer(async (ctx) => {
    const [inviteCode] = createRootInvites(ctx.db, 1, ctx.now());
    for (const ticks of [
      {},
      { adult: true },
      { acceptTerms: true },
      { adult: false, acceptTerms: true },
      { adult: 'true', acceptTerms: 1 },
    ]) {
      const refused = await call(ctx.baseUrl, null, 'POST', '/api/auth/register/options', { inviteCode, displayName: 'Kid', ...ticks });
      assert.equal(refused.status, 400, JSON.stringify(ticks));
    }
    const member = await ctx.member('Asha');
    assert.equal((await member.call('GET', '/api/me')).body.needsAgreement, false);
    const row = ctx.db.prepare('SELECT age_confirmed_at AS age, terms_version AS v, terms_accepted_at AS at FROM users WHERE id = ?').get(member.id) as { age: number; v: string; at: number };
    assert.deepEqual({ ...row }, { age: BASE, v: TERMS_VERSION, at: BASE });
  });
});

test('existing members must agree before taking part, but can always read, leave, report and delete', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const { tableId, roomId } = await openRoom(ctx, a, b);
    const wall = await a.call('POST', '/api/prompts', post('What do you miss most?'));
    const promptId = wall.body.prompt?.id ?? wall.body.id;
    ctx.db.prepare('UPDATE users SET age_confirmed_at = NULL, terms_version = NULL WHERE id = ?').run(a.id);

    assert.equal((await a.call('GET', '/api/me')).body.needsAgreement, true);
    const blocked: Array<[string, unknown]> = [
      ['/api/prompts', post('Another question?')],
      [`/api/prompts/${promptId}/answers`, post('An answer')],
      ['/api/invites', undefined],
      ['/api/tables/join', undefined],
      [`/api/tables/${tableId}/draft`, { text: 'hello' }],
      [`/api/tables/${tableId}/answer`, line('hello there')],
      [`/api/tables/${tableId}/room`, { decision: 'yes' }],
      [`/api/rooms/${roomId}/messages`, line('hello there')],
    ];
    for (const [path, body] of blocked) {
      const reply = await a.call('POST', path, body);
      assert.equal(reply.status, 403, path);
      assert.equal(reply.body.code, 'AGREEMENT_REQUIRED', path);
    }
    assert.equal((await a.call('GET', '/api/wall')).status, 200);
    assert.equal((await a.call('GET', '/api/me/export')).status, 200);
    assert.equal((await a.call('DELETE', `/api/prompts/${promptId}`)).status, 200);
    assert.equal((await a.call('POST', `/api/rooms/${roomId}/report`)).status, 200);
    assert.equal((await a.call('POST', `/api/rooms/${roomId}/leave`, {})).status, 200);

    assert.equal((await a.call('POST', '/api/me/agreement', { adult: true })).status, 400);
    const agreed = await a.call('POST', '/api/me/agreement', { adult: true, acceptTerms: true });
    assert.equal(agreed.body.needsAgreement, false);
    assert.equal((await a.call('POST', '/api/prompts', post('Now I can ask?'))).status, 201);

    // New terms ask again.
    ctx.db.prepare("UPDATE users SET terms_version = '2020-01-01' WHERE id = ?").run(a.id);
    assert.equal((await a.call('GET', '/api/me')).body.needsAgreement, true);
  });
});

test('export and delete need a fresh passkey check and a session', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    ctx.advance(REAUTH_WINDOW_MS + 1);
    for (const [method, path] of [['GET', '/api/me/export'], ['DELETE', '/api/me']]) {
      const stale = await a.call(method, path);
      assert.equal(stale.status, 403);
      assert.equal(stale.body.code, 'REAUTH_REQUIRED');
      assert.equal((await call(ctx.baseUrl, null, method, path)).status, 401);
    }
    assert.equal(countOf(ctx.db, 'SELECT COUNT(*) AS n FROM credentials'), 1);
  });
});

test('the export holds my data and none of my partner\u2019s', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const { roomId } = await openRoom(ctx, a, b);
    await a.call('POST', '/api/prompts', { ...post('What do you miss most?'), anonymous: true });
    await b.call('POST', `/api/rooms/${roomId}/report`);
    const { status, body } = await a.call('GET', '/api/me/export');
    assert.equal(status, 200);
    assert.equal(body.account.displayName, 'Asha');
    assert.equal(body.prompts[0].anonymous, true);
    assert.equal(body.tables[0].myAnswer, 'Asha secret answer about rain');
    assert.equal(body.roomMessages[0].text, 'Asha message in the room');
    assert.equal(body.passkeys.length, 1);
    const raw = JSON.stringify(body);
    assert.ok(!raw.includes('Ben'));
    assert.ok(!raw.includes(b.id));
    assert.deepEqual(body.reportsYouMade, []);
    assert.deepEqual(body.peopleYouBlocked, []);
  });
});

test('deleting an account removes the person and their words, and closes their room', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const { tableId, roomId } = await openRoom(ctx, a, b);
    const mine = await a.call('POST', '/api/prompts', post('What do you miss most?'));
    const mineId = mine.body.prompt?.id ?? mine.body.id;
    await b.call('POST', `/api/prompts/${mineId}/answers`, post('My old street'));
    const theirs = await b.call('POST', '/api/prompts', post('What did you eat today?'));
    const theirsId = theirs.body.prompt?.id ?? theirs.body.id;
    ctx.advance(5_000);
    await a.call('POST', `/api/prompts/${theirsId}/answers`, post('Rice and dal'));
    await a.call('GET', '/api/invites');
    const code = (ctx.db.prepare('SELECT code FROM invites WHERE inviter_id = ? LIMIT 1').get(a.id) as { code: string }).code;

    const deleted = await a.call('DELETE', '/api/me');
    assert.equal(deleted.status, 200);
    assert.match(deleted.cookie ?? '', /tt_session=;/);

    assert.equal((await a.call('GET', '/api/me')).body.signedIn, false);
    const signin = await call(ctx.baseUrl, null, 'POST', '/api/auth/signin/options', {});
    const again = await call(ctx.baseUrl, null, 'POST', '/api/auth/signin/verify', {
      ceremonyId: signin.body.ceremonyId,
      response: fakeResponse(a.credentialId, signin.body.options),
    });
    assert.equal(again.status, 401);
    assert.equal(canClaimLegacyUser(ctx.db, a.id, 'the-wall'), false);
    assert.equal((await call(ctx.baseUrl, null, 'GET', `/api/invites/${code}`)).body.valid, false);

    for (const table of ['prompts', 'answers', 'credentials', 'sessions', 'recovery_codes', 'room_messages', 'room_invites', 'table_queue']) {
      assert.equal(countOf(ctx.db, `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, a.id), 0, table);
    }
    const user = ctx.db.prepare('SELECT display_name AS name, country, deleted_at AS at FROM users WHERE id = ?').get(a.id) as Record<string, unknown>;
    assert.deepEqual({ ...user }, { name: null, country: null, at: ctx.now() });

    // Ben keeps his own prompt and words; its activity no longer reflects the deleted answer.
    const kept = ctx.db.prepare('SELECT created_at AS c, last_activity_at AS l FROM prompts WHERE id = ?').get(theirsId) as { c: number; l: number };
    assert.equal(kept.l, kept.c);
    const room = await b.call('GET', '/api/rooms/current');
    assert.equal(room.body.status, 'closed');
    assert.equal(room.body.room.closed.reason, 'partner_left');
    assert.equal(countOf(ctx.db, 'SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?', roomId), 1);
    const table = await b.call('GET', '/api/tables/current');
    assert.equal(table.body.table.id, tableId);
    assert.equal(table.body.table.partnerAnswer, null);
    assert.equal(table.body.table.myAnswer.body, 'Ben private answer about trains');
  });
});

test('deleting an account keeps reported text for review, until the reported-content limit', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const { roomId } = await openRoom(ctx, a, b);
    await b.call('POST', `/api/rooms/${roomId}/report`);
    assert.equal((await a.call('DELETE', '/api/me')).status, 200);
    const evidence = () => countOf(ctx.db, 'SELECT COUNT(*) AS n FROM room_messages WHERE user_id = ?', a.id);
    const answer = () => (ctx.db.prepare('SELECT answer_body AS t FROM table_seats WHERE user_id = ?').get(a.id) as { t: string | null }).t;
    assert.equal(evidence(), 1);
    assert.equal(answer(), 'Asha secret answer about rain');
    runRetention(ctx.db, ctx.now() + REPORTED_CONTENT_RETENTION_MS - DAY);
    assert.equal(evidence(), 1);
    runRetention(ctx.db, ctx.now() + REPORTED_CONTENT_RETENTION_MS);
    assert.equal(evidence(), 0);
    assert.equal(answer(), null);
    // The count of reports still stands.
    assert.equal(countOf(ctx.db, "SELECT COUNT(*) AS n FROM reports WHERE item_type = 'room_seat'"), 1);
  });
});

test('tables, rooms and their answers are deleted after 30 days', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    await openRoom(ctx, a, b);
    const total = () =>
      ['tables', 'table_seats', 'rooms', 'room_invites'].reduce((sum, t) => sum + countOf(ctx.db, `SELECT COUNT(*) AS n FROM ${t}`), 0);
    const start = ctx.now();
    runRetention(ctx.db, start + TABLE_RETENTION_MS - DAY);
    assert.equal(total(), 6);
    assert.equal(countOf(ctx.db, 'SELECT COUNT(*) AS n FROM room_messages'), 0);
    runRetention(ctx.db, start + TABLE_RETENTION_MS);
    assert.equal(total(), 0);
  });
});

test('waitlist addresses are forgotten on time, and unsubscribes outlive them', () => {
  const db = createDatabase(':memory:');
  enqueueWaitlist(db, { email: 'left@example.com', note: 'hi' }, BASE);
  enqueueWaitlist(db, { email: 'waiting@example.com' }, BASE);
  suppressWaitlistByEmail(db, 'left@example.com', 'unsubscribe', BASE);
  const stored = () =>
    (db.prepare('SELECT email_encrypted AS e FROM waitlist_entries ORDER BY id').all() as Array<{ e: string }>).map((r) => r.e);
  scrubOldWaitlistEntries(db, BASE + WAITLIST_DONE_RETENTION_MS - 1);
  assert.deepEqual(stored(), ['plain:left@example.com', 'plain:waiting@example.com']);
  scrubOldWaitlistEntries(db, BASE + WAITLIST_DONE_RETENTION_MS);
  assert.deepEqual(stored(), ['', 'plain:waiting@example.com']);
  assert.equal(enqueueWaitlist(db, { email: 'left@example.com' }, BASE).suppressed, true);
  scrubOldWaitlistEntries(db, BASE + WAITLIST_PENDING_RETENTION_MS);
  assert.deepEqual(stored(), []);
  assert.equal(enqueueWaitlist(db, { email: 'left@example.com' }, BASE).suppressed, true);
  db.close();
});

test('turning on waitlist encryption later encrypts old addresses and keeps unsubscribes working', () => {
  const db = createDatabase(':memory:');
  const encryptionKey = 'a-long-test-key';
  enqueueWaitlist(db, { email: 'old@example.com' }, BASE);
  enqueueWaitlist(db, { email: 'left@example.com' }, BASE);
  suppressWaitlistByEmail(db, 'left@example.com', 'unsubscribe', BASE);
  suppressWaitlistByEmail(db, 'never-queued@example.com', 'manual', BASE);

  assert.equal(encryptPlainWaitlistEntries(db, undefined), 0);
  assert.equal(encryptPlainWaitlistEntries(db, encryptionKey), 2);
  assert.equal(encryptPlainWaitlistEntries(db, encryptionKey), 0);
  const rows = db.prepare('SELECT email_encrypted AS e FROM waitlist_entries ORDER BY id').all() as Array<{ e: string }>;
  assert.ok(rows.every((row) => row.e.startsWith('enc:v1:')));
  assert.equal(decryptWaitlistEmail(rows[0].e, encryptionKey), 'old@example.com');

  const again = (email: string) => enqueueWaitlist(db, { email }, BASE, { encryptionKey });
  assert.deepEqual(again('old@example.com'), { inserted: false, suppressed: false });
  assert.equal(again('left@example.com').suppressed, true);
  assert.equal(again('never-queued@example.com').suppressed, true);
  db.close();
});

test('the site says who runs it', async () => {
  await withServer(async (ctx) => {
    const { body } = await call(ctx.baseUrl, null, 'GET', '/api/legal');
    assert.deepEqual(body, { name: 'Test Operator', contactEmail: 'privacy@example.com', mapReading: false });
  });
});
