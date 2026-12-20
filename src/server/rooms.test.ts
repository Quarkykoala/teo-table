import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createRootInvites } from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import {
  containsContactDetails,
  ROOM_INVITE_TTL_MS,
  ROOM_MIN_COMPATIBILITY,
  ROOM_MESSAGE_INTERVAL_MS,
  ROOM_MESSAGE_RETENTION_MS,
  ROOM_TTL_MS,
  type RoomInviteState,
  type RoomView,
} from './rooms.ts';
import type { TableView } from './tables.ts';

const BASE_TIME = 1_800_000_000_000;

interface Ctx {
  baseUrl: string;
  db: DatabaseSync;
  now: () => number;
  advance: (ms: number) => void;
}

interface RoomCurrent {
  status: 'none' | 'open' | 'closed';
  room?: RoomView;
}

async function withServer(run: (ctx: Ctx) => Promise<void>): Promise<void> {
  let time = BASE_TIME;
  const db = createDatabase(':memory:');
  const options: CreateAppOptions = {
    db,
    now: () => time,
    passkeys: fakePasskeys(),
    rateLimit: { max: 100_000 },
    ipRateLimit: { max: 100_000 },
    reportRateLimit: { max: 100_000 },
    authRateLimit: { max: 100_000 },
  };
  const server: Server = createApp(options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run({
      baseUrl: `http://127.0.0.1:${port}`,
      db,
      now: () => time,
      advance: (ms) => {
        time += ms;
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

class Client {
  cookie: string | null = null;
  userId: string | null = null;
  constructor(private readonly baseUrl: string) {}

  private async send<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
    const headers = new Headers(init.headers);
    if (this.cookie) headers.set('cookie', this.cookie);
    if (init.body !== undefined) headers.set('content-type', 'application/json');
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as T };
  }

  get<T>(path: string): Promise<{ status: number; body: T }> {
    return this.send<T>(path);
  }

  post<T>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
    return this.send<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
  }
}

async function createMember(ctx: Ctx, name: string, country: string): Promise<Client> {
  const client = new Client(ctx.baseUrl);
  const [inviteCode] = createRootInvites(ctx.db, 1, ctx.now());
  const joined = await joinWithInvite(ctx.baseUrl, inviteCode, name);
  client.cookie = joined.cookie;
  const row = ctx.db
    .prepare('SELECT user_id AS userId FROM credentials WHERE id = ?')
    .get(joined.credentialId) as { userId: string };
  client.userId = row.userId;
  assert.equal((await client.post('/api/me', { country })).status, 200);
  return client;
}

function payload(text: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { body: text, composeMs: 4_000, keystrokes: text.length, ...overrides };
}

async function seat(ctx: Ctx, a: Client, b: Client): Promise<TableView> {
  ctx.advance(1_000);
  assert.equal((await a.post<{ status: string }>('/api/tables/join')).body.status, 'waiting');
  ctx.advance(1_000);
  const joined = await b.post<{ status: string; table: TableView }>('/api/tables/join');
  assert.equal(joined.body.status, 'seated');
  return joined.body.table;
}

const CLOSE_A = 'Morning walks by the sea with tea';
const CLOSE_B = 'Morning walks by the sea with my tea';

/** Seats two members and reveals their table. Default answers are close enough (100%) for a room. */
async function reveal(ctx: Ctx, a: Client, b: Client, answers: [string, string] = [CLOSE_A, CLOSE_B]): Promise<TableView> {
  const table = await seat(ctx, a, b);
  ctx.advance(1_000);
  assert.equal((await a.post(`/api/tables/${table.id}/answer`, payload(answers[0]))).status, 200);
  ctx.advance(1_000);
  const done = await b.post<{ table: TableView }>(`/api/tables/${table.id}/answer`, payload(answers[1]));
  assert.equal(done.status, 200);
  assert.equal(done.body.table.revealed, true);
  return done.body.table;
}

async function decide(client: Client, tableId: string, decision: 'yes' | 'no') {
  return client.post<{ invite?: RoomInviteState; error?: string }>(`/api/tables/${tableId}/room`, { decision });
}

async function tableInvite(client: Client): Promise<RoomInviteState | null> {
  const current = await client.get<{ table?: TableView }>('/api/tables/current');
  return current.body.table?.roomInvite ?? null;
}

async function room(client: Client, after?: number): Promise<RoomCurrent> {
  const response = await client.get<RoomCurrent>(`/api/rooms/current${after !== undefined ? `?after=${after}` : ''}`);
  assert.equal(response.status, 200);
  return response.body;
}

async function openRoom(ctx: Ctx, a: Client, b: Client): Promise<{ table: TableView; roomId: string }> {
  const table = await reveal(ctx, a, b);
  assert.equal((await decide(a, table.id, 'yes')).body.invite?.state, 'waiting');
  const second = await decide(b, table.id, 'yes');
  assert.equal(second.body.invite?.state, 'opened');
  const roomId = second.body.invite?.state === 'opened' ? second.body.invite.roomId : '';
  return { table, roomId };
}

test('the room offer appears only after the reveal and opens only when both say yes', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const table = await seat(ctx, a, b);
    assert.equal(table.roomInvite, null);
    assert.equal((await decide(a, table.id, 'yes')).status, 409);

    ctx.advance(1_000);
    await a.post(`/api/tables/${table.id}/answer`, payload(CLOSE_A));
    await b.post(`/api/tables/${table.id}/answer`, payload(CLOSE_B));

    assert.equal((await tableInvite(a))?.state, 'open');
    assert.equal((await tableInvite(b))?.state, 'open');

    const first = await decide(a, table.id, 'yes');
    assert.equal(first.body.invite?.state, 'waiting');
    assert.equal((await room(a)).status, 'none');
    // The partner still just sees an open offer: nothing says the other person said yes.
    assert.equal((await tableInvite(b))?.state, 'open');

    const second = await decide(b, table.id, 'yes');
    assert.equal(second.body.invite?.state, 'opened');
    const roomA = await room(a);
    const roomB = await room(b);
    assert.equal(roomA.status, 'open');
    assert.equal(roomB.status, 'open');
    assert.equal(roomA.room?.id, roomB.room?.id);
    assert.equal(roomA.room?.partnerCountry, 'GB');
    assert.equal(roomB.room?.partnerCountry, 'IN');
    assert.equal(roomA.room?.prompt, table.prompt);
    assert.equal(roomA.room?.expiresAt, ctx.now() + ROOM_TTL_MS);
    assert.equal((await tableInvite(a))?.state, 'opened');
    // Saying yes again is harmless.
    assert.equal((await decide(a, table.id, 'yes')).body.invite?.state, 'opened');
  });
});

test('no room is suggested below 80% compatibility, and it cannot be forced', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const table = await reveal(ctx, a, b, ['A quiet morning walk by the sea', 'Morning tea while the city sleeps']);
    assert.ok(table.meter !== null && table.meter < ROOM_MIN_COMPATIBILITY);
    assert.equal(table.roomInvite, null);
    assert.equal(await tableInvite(a), null);
    assert.equal((await decide(a, table.id, 'yes')).status, 403);
    assert.equal((await decide(b, table.id, 'yes')).status, 403);
    const count = ctx.db.prepare('SELECT COUNT(*) AS n FROM rooms').get() as { n: number };
    assert.equal(Number(count.n), 0);
  });

  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const table = await reveal(ctx, a, b);
    assert.ok(table.meter !== null && table.meter >= ROOM_MIN_COMPATIBILITY);
    assert.equal(table.roomInvite?.state, 'open');
  });
});

test('a no is private and final; the other person only sees the window lapse', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const table = await reveal(ctx, a, b);

    assert.equal((await decide(a, table.id, 'yes')).body.invite?.state, 'waiting');
    assert.equal((await decide(b, table.id, 'no')).body.invite?.state, 'declined');
    assert.equal((await decide(b, table.id, 'yes')).status, 409);

    // Until the window ends, A cannot tell a "no" from "not yet".
    assert.equal((await tableInvite(a))?.state, 'waiting');
    ctx.advance(ROOM_INVITE_TTL_MS);
    assert.equal((await tableInvite(a))?.state, 'lapsed');
    assert.equal((await tableInvite(b))?.state, 'declined');
    assert.equal((await room(a)).status, 'none');
    assert.equal((await decide(a, table.id, 'yes')).status, 409);
    const count = ctx.db.prepare('SELECT COUNT(*) AS n FROM rooms').get() as { n: number };
    assert.equal(Number(count.n), 0);
  });
});

test('a yes can be withdrawn while waiting, and no decision is possible after the window', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const table = await reveal(ctx, a, b);
    assert.equal((await decide(a, table.id, 'yes')).body.invite?.state, 'waiting');
    assert.equal((await decide(a, table.id, 'no')).body.invite?.state, 'declined');
    assert.equal((await decide(b, table.id, 'yes')).body.invite?.state, 'waiting');

    ctx.advance(ROOM_INVITE_TTL_MS);
    assert.equal((await tableInvite(b))?.state, 'lapsed');
    const late = await decide(b, table.id, 'yes');
    assert.equal(late.body.invite?.state, undefined);
  });

  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const table = await reveal(ctx, a, b);
    ctx.advance(ROOM_INVITE_TTL_MS);
    assert.equal((await decide(a, table.id, 'yes')).status, 409);
    assert.equal((await decide(a, table.id, 'maybe' as 'yes')).status, 400);
    const outsider = await createMember(ctx, 'Cleo', 'FR');
    assert.equal((await decide(outsider, table.id, 'yes')).status, 404);
  });
});

test('messages follow the human-writing rules, block contact details, and are rate limited', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const { roomId } = await openRoom(ctx, a, b);

    const sent = await a.post<{ message: { id: number; mine: boolean; body: string } }>(
      `/api/rooms/${roomId}/messages`,
      payload('Hello from Pune! I have 3 cats.'),
    );
    assert.equal(sent.status, 200);
    assert.equal(sent.body.message.mine, true);

    const seen = await room(b);
    assert.equal(seen.room?.messages.length, 1);
    assert.equal(seen.room?.messages[0]?.mine, false);
    assert.equal(seen.room?.messages[0]?.body, 'Hello from Pune! I have 3 cats.');
    assert.equal((await room(b, sent.body.message.id)).room?.messages.length, 0);

    assert.equal((await a.post(`/api/rooms/${roomId}/messages`, payload('Too fast'))).status, 429);
    ctx.advance(ROOM_MESSAGE_INTERVAL_MS);
    assert.equal((await a.post(`/api/rooms/${roomId}/messages`, payload('pasted words here', { keystrokes: 0 }))).status, 400);
    const contact = await a.post<{ error: string }>(`/api/rooms/${roomId}/messages`, payload('message me at asha@example.com'));
    assert.equal(contact.status, 400);
    assert.match(contact.body.error, /contact details/);
    assert.equal((await a.post(`/api/rooms/${roomId}/messages`, payload(''))).status, 400);
    assert.equal((await a.post(`/api/rooms/${roomId}/messages`, payload('x'.repeat(1001)))).status, 400);

    const outsider = await createMember(ctx, 'Cleo', 'FR');
    assert.equal((await outsider.post(`/api/rooms/${roomId}/messages`, payload('hi there'))).status, 404);
    assert.equal((await room(outsider)).status, 'none');
  });
});

test('either person can leave at any time; it ends the room for both', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const { roomId } = await openRoom(ctx, a, b);
    await a.post(`/api/rooms/${roomId}/messages`, payload('Nice to meet you'));

    ctx.advance(5_000);
    assert.equal((await b.post(`/api/rooms/${roomId}/leave`, {})).status, 200);

    const mine = await room(b);
    const theirs = await room(a);
    assert.equal(mine.status, 'closed');
    assert.equal(mine.room?.closed?.reason, 'left');
    assert.equal(theirs.status, 'closed');
    assert.equal(theirs.room?.closed?.reason, 'partner_left');
    assert.deepEqual(theirs.room?.messages, []);
    assert.equal((await a.post(`/api/rooms/${roomId}/messages`, payload('Still there?'))).status, 409);
    // Leaving twice is fine.
    assert.equal((await b.post(`/api/rooms/${roomId}/leave`, {})).status, 200);
    // Without a block the two can be paired again.
    ctx.advance(60_000);
    const next = await seat(ctx, a, b);
    assert.ok(next.id);
  });
});

test('leaving with "don\'t pair me with them again" stops future tables between the two', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const { roomId } = await openRoom(ctx, a, b);
    assert.equal((await a.post(`/api/rooms/${roomId}/leave`, { block: true })).status, 200);

    ctx.advance(60_000);
    assert.equal((await a.post<{ status: string }>('/api/tables/join')).body.status, 'waiting');
    assert.equal((await b.post<{ status: string }>('/api/tables/join')).body.status, 'waiting');

    const c = await createMember(ctx, 'Cleo', 'FR');
    assert.equal((await c.post<{ status: string }>('/api/tables/join')).body.status, 'seated');
  });
});

test('reporting in a room closes it, blocks the pair, and counts toward the table block', async () => {
  await withServer(async (ctx) => {
    const target = await createMember(ctx, 'Target', 'GB');
    const reporters = [
      await createMember(ctx, 'R1', 'IN'),
      await createMember(ctx, 'R2', 'JP'),
      await createMember(ctx, 'R3', 'FR'),
    ];
    for (const reporter of reporters) {
      ctx.advance(60_000);
      const { roomId } = await openRoom(ctx, reporter, target);
      assert.equal((await reporter.post(`/api/rooms/${roomId}/report`)).status, 200);
      assert.equal((await room(target)).room?.closed?.reason, 'partner_left');
      assert.equal((await room(reporter)).room?.closed?.reason, 'reported');
    }
    const blocked = await target.post<{ error: string }>('/api/tables/join');
    assert.equal(blocked.status, 403);
  });
});

test('rooms close after 24 hours and messages are purged 7 days later unless reported', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const c = await createMember(ctx, 'Cleo', 'FR');
    const d = await createMember(ctx, 'Dev', 'JP');
    const first = await openRoom(ctx, a, b);
    await a.post(`/api/rooms/${first.roomId}/messages`, payload('First room message'));
    const second = await openRoom(ctx, c, d);
    await c.post(`/api/rooms/${second.roomId}/messages`, payload('Second room message'));
    await d.post(`/api/rooms/${second.roomId}/report`);

    ctx.advance(ROOM_TTL_MS);
    assert.equal((await room(b)).room?.closed?.reason, 'expired');

    ctx.advance(ROOM_MESSAGE_RETENTION_MS);
    await room(a);
    const left = ctx.db.prepare('SELECT room_id AS roomId FROM room_messages').all() as Array<{ roomId: string }>;
    assert.deepEqual(left.map((row) => row.roomId), [second.roomId]);
  });
});

test('someone who reported the table is not offered a room', async () => {
  await withServer(async (ctx) => {
    const a = await createMember(ctx, 'Asha', 'IN');
    const b = await createMember(ctx, 'Ben', 'GB');
    const table = await reveal(ctx, a, b);
    assert.equal((await a.post(`/api/tables/${table.id}/report`)).status, 200);
    assert.equal(await tableInvite(a), null);
    assert.equal((await decide(a, table.id, 'yes')).status, 403);
    // B still sees an ordinary offer that simply never opens.
    assert.equal((await decide(b, table.id, 'yes')).body.invite?.state, 'waiting');
  });
});

test('contact detail filter catches links, emails, phones and handles but not ordinary numbers', () => {
  for (const text of [
    'see https://example.org',
    'www.mysite.net',
    'find me on example.com',
    'mail asha@example.co.uk',
    'call +91 98765 43210',
    'my number is (555) 123-4567',
    "I'm @asha_writes there",
  ]) {
    assert.equal(containsContactDetails(text), true, text);
  }
  for (const text of [
    "I'm 29 and have 3 cats",
    'I lived there from 2019-2023',
    'It costs 1,000 rupees',
    'Meet at 10:30 for tea',
    'The end.It was lovely',
    'email is something I rarely check',
  ]) {
    assert.equal(containsContactDetails(text), false, text);
  }
});
