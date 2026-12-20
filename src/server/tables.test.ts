import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { banUser, createRootInvites } from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import { TABLE_PROMPTS } from './tablePrompts.ts';
import {
  QUEUE_EXPIRED_NOTICE_MS,
  QUEUE_TTL_MS,
  TABLE_DRAFT_INTERVAL_MS,
  TABLE_RECENT_WINDOW_MS,
  TABLE_TTL_MS,
  type TableView,
} from './tables.ts';

const BASE_TIME = 1_800_000_000_000;

interface Ctx {
  baseUrl: string;
  db: DatabaseSync;
  now: () => number;
  advance: (ms: number) => void;
}

interface JoinBody {
  status?: 'waiting' | 'seated';
  table?: TableView;
  error?: string;
}

interface CurrentBody {
  status: 'none' | 'waiting' | 'seated';
  queueExpired?: boolean;
  table?: TableView;
  error?: string;
}

interface AnswerBody {
  table: TableView;
  error?: string;
}

interface DraftBody {
  meter: number | null;
  error?: string;
}

async function withServer(
  run: (ctx: Ctx) => Promise<void>,
  overrides: Partial<CreateAppOptions> = {},
): Promise<void> {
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
    ...overrides,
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
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookie) {
      headers.set('cookie', this.cookie);
    }
    if (init.body !== undefined) {
      headers.set('content-type', 'application/json');
    }
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      if (pair) {
        this.cookie = pair.trim();
      }
    }
    return response;
  }

  private async parse<T>(response: Response): Promise<{ status: number; body: T }> {
    const text = await response.text();
    let body: unknown = null;
    if (text.length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    return { status: response.status, body: body as T };
  }

  async get<T>(path: string): Promise<{ status: number; body: T }> {
    return this.parse<T>(await this.request(path));
  }

  async post<T>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
    return this.parse<T>(
      await this.request(path, {
        method: 'POST',
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  }

  async del<T>(path: string): Promise<{ status: number; body: T }> {
    return this.parse<T>(await this.request(path, { method: 'DELETE' }));
  }
}

async function createMember(ctx: Ctx, displayName: string, country?: string): Promise<Client> {
  const client = new Client(ctx.baseUrl);
  const [inviteCode] = createRootInvites(ctx.db, 1, ctx.now());
  const joined = await joinWithInvite(ctx.baseUrl, inviteCode, displayName);
  client.cookie = joined.cookie;
  const row = ctx.db
    .prepare('SELECT user_id AS userId FROM credentials WHERE id = ?')
    .get(joined.credentialId) as { userId: string };
  client.userId = row.userId;
  if (country !== undefined) {
    const updated = await client.post<{ country: string | null }>('/api/me', { country });
    assert.equal(updated.status, 200);
  }
  return client;
}

function answerPayload(text: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { body: text, composeMs: 6_000, keystrokes: text.length, ...overrides };
}

function countTables(db: DatabaseSync): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM tables').get() as { n: number };
  return Number(row.n);
}

function countSeats(db: DatabaseSync): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM table_seats').get() as { n: number };
  return Number(row.n);
}

function countQueue(db: DatabaseSync): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM table_queue').get() as { n: number };
  return Number(row.n);
}

function dbSnapshot(db: DatabaseSync): string {
  return JSON.stringify({
    tables: db.prepare('SELECT * FROM tables ORDER BY id').all(),
    seats: db.prepare('SELECT * FROM table_seats ORDER BY id').all(),
    queue: db.prepare('SELECT * FROM table_queue ORDER BY user_id').all(),
    reports: db.prepare('SELECT * FROM reports ORDER BY id').all(),
  });
}

async function current(client: Client): Promise<CurrentBody> {
  const response = await client.get<CurrentBody>('/api/tables/current');
  assert.equal(response.status, 200);
  return response.body;
}

async function pair(ctx: Ctx, first: Client, second: Client): Promise<TableView> {
  ctx.advance(1_000);
  const firstJoin = await first.post<JoinBody>('/api/tables/join');
  assert.equal(firstJoin.status, 200);
  assert.equal(firstJoin.body.status, 'waiting');
  ctx.advance(1_000);
  const secondJoin = await second.post<JoinBody>('/api/tables/join');
  assert.equal(secondJoin.status, 200);
  assert.equal(secondJoin.body.status, 'seated');
  assert.ok(secondJoin.body.table);
  return secondJoin.body.table;
}

test('members need a country: join without one is 400 and country can be set, changed, and cleared', async () => {
  await withServer(async (ctx) => {
    const member = await createMember(ctx, 'Nomad');
    const rejected = await member.post<{ error: string }>('/api/tables/join');
    assert.equal(rejected.status, 400);
    assert.ok(rejected.body.error.length > 0);

    const invalid = await member.post<{ error: string }>('/api/me', { country: 'ZZ' });
    assert.equal(invalid.status, 400);
    const wrongType = await member.post<{ error: string }>('/api/me', { country: 42 });
    assert.equal(wrongType.status, 400);

    const set = await member.post<{ country: string | null }>('/api/me', { country: 'us' });
    assert.equal(set.status, 200);
    assert.equal(set.body.country, 'US');
    assert.equal((await member.get<{ country: string | null }>('/api/me')).body.country, 'US');

    const renamed = await member.post<{ displayName: string | null; country: string | null }>(
      '/api/me',
      { displayName: 'Nomad Renamed' },
    );
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.displayName, 'Nomad Renamed');
    assert.equal(renamed.body.country, 'US');

    const cleared = await member.post<{ country: string | null }>('/api/me', { country: null });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.country, null);
    assert.equal((await member.get<{ country: string | null }>('/api/me')).body.country, null);

    const again = await member.post<{ error: string }>('/api/tables/join');
    assert.equal(again.status, 400);
    assert.equal(countTables(ctx.db), 0);
  });
});

test('members in the same country pair with each other; the next joiner takes the oldest waiter', async () => {
  await withServer(async (ctx) => {
    const first = await createMember(ctx, 'First', 'US');
    const second = await createMember(ctx, 'Second', 'US');
    const third = await createMember(ctx, 'Third', 'JP');

    const joinFirst = await first.post<JoinBody>('/api/tables/join');
    assert.equal(joinFirst.status, 200);
    assert.equal(joinFirst.body.status, 'waiting');
    assert.equal(countTables(ctx.db), 0);
    assert.equal((await current(first)).status, 'waiting');

    ctx.advance(1_000);
    const joinSecond = await second.post<JoinBody>('/api/tables/join');
    assert.equal(joinSecond.status, 200);
    assert.equal(joinSecond.body.status, 'seated');
    const table = joinSecond.body.table;
    assert.ok(table);
    assert.equal(table.myCountry, 'US');
    assert.equal(table.partnerCountry, 'US');
    assert.equal(countTables(ctx.db), 1);
    assert.equal((await current(first)).table?.id, table.id);

    ctx.advance(1_000);
    const joinThird = await third.post<JoinBody>('/api/tables/join');
    assert.equal(joinThird.status, 200);
    assert.equal(joinThird.body.status, 'waiting');
    assert.equal(countTables(ctx.db), 1);
  });
});

test('different-country members are paired with the same prompt; joining twice returns the same table', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    const table = await pair(ctx, ada, ken);

    assert.ok(TABLE_PROMPTS.includes(table.prompt));
    assert.equal(table.myCountry, 'JP');
    assert.equal(table.partnerCountry, 'US');

    const adaJoinAgain = await ada.post<JoinBody>('/api/tables/join');
    assert.equal(adaJoinAgain.status, 200);
    assert.equal(adaJoinAgain.body.status, 'seated');
    assert.equal(adaJoinAgain.body.table?.id, table.id);
    assert.equal(adaJoinAgain.body.table?.prompt, table.prompt);
    assert.equal(adaJoinAgain.body.table?.myCountry, 'US');
    assert.equal(adaJoinAgain.body.table?.partnerCountry, 'JP');

    const kenJoinAgain = await ken.post<JoinBody>('/api/tables/join');
    assert.equal(kenJoinAgain.body.status, 'seated');
    assert.equal(kenJoinAgain.body.table?.id, table.id);
    assert.equal(kenJoinAgain.body.table?.prompt, table.prompt);

    const adaCurrent = await current(ada);
    const kenCurrent = await current(ken);
    assert.equal(adaCurrent.status, 'seated');
    assert.equal(kenCurrent.status, 'seated');
    assert.equal(adaCurrent.table?.id, table.id);
    assert.equal(kenCurrent.table?.id, table.id);
    assert.equal(adaCurrent.table?.prompt, kenCurrent.table?.prompt);
    assert.equal(countTables(ctx.db), 1);
    assert.equal(countSeats(ctx.db), 2);
    assert.equal(countQueue(ctx.db), 0);
  });
});

test('leaving the queue removes your waiting entry', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    assert.equal((await ada.post<JoinBody>('/api/tables/join')).body.status, 'waiting');
    const left = await ada.del<{ left: boolean }>('/api/tables/queue');
    assert.equal(left.status, 200);
    assert.deepEqual(left.body, { left: true });
    assert.equal((await current(ada)).status, 'none');
    const kenJoin = await ken.post<JoinBody>('/api/tables/join');
    assert.equal(kenJoin.body.status, 'waiting');
    assert.equal(countTables(ctx.db), 0);
  });
});

test('queue entries older than ten minutes are dropped', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    assert.equal((await ada.post<JoinBody>('/api/tables/join')).body.status, 'waiting');
    ctx.advance(QUEUE_TTL_MS + 1_000);
    const kenJoin = await ken.post<JoinBody>('/api/tables/join');
    assert.equal(kenJoin.body.status, 'waiting');
    assert.equal(countTables(ctx.db), 0);
    assert.equal((await current(ada)).status, 'none');
    assert.equal((await current(ken)).status, 'waiting');
    ctx.advance(1_000);
    const adaAgain = await ada.post<JoinBody>('/api/tables/join');
    assert.equal(adaAgain.body.status, 'seated');
    assert.equal(countTables(ctx.db), 1);
  });
});

test('queue expiration is reported once as queueExpired and the notice clears after an hour', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');

    assert.equal((await ada.post<JoinBody>('/api/tables/join')).body.status, 'waiting');
    ctx.advance(QUEUE_TTL_MS / 2);
    assert.equal((await current(ada)).status, 'waiting');

    // Polling while queued does not refresh the ten-minute limit.
    ctx.advance(QUEUE_TTL_MS / 2 + 1_000);
    assert.deepEqual(await current(ada), { status: 'none', queueExpired: true });
    assert.deepEqual(await current(ada), { status: 'none' });
    assert.deepEqual(await current(ken), { status: 'none' });

    // A purge triggered by someone else is still reported once to the purged member.
    ctx.advance(1_000);
    assert.equal((await ken.post<JoinBody>('/api/tables/join')).body.status, 'waiting');
    ctx.advance(QUEUE_TTL_MS + 1_000);
    assert.deepEqual(await current(ada), { status: 'none' });
    assert.deepEqual(await current(ken), { status: 'none', queueExpired: true });
    assert.deepEqual(await current(ken), { status: 'none' });

    // After an hour, an unreported purge notice is dropped.
    assert.equal((await ken.post<JoinBody>('/api/tables/join')).body.status, 'waiting');
    ctx.advance(QUEUE_TTL_MS + 1_000);
    assert.deepEqual(await current(ada), { status: 'none' });
    ctx.advance(QUEUE_EXPIRED_NOTICE_MS + 1_000);
    assert.deepEqual(await current(ken), { status: 'none' });
  });
});

test('banned and blocked members cannot join tables', async () => {
  await withServer(async (ctx) => {
    const banned = await createMember(ctx, 'Banned', 'US');
    assert.equal((await banned.post<JoinBody>('/api/tables/join')).status, 200);
    banUser(ctx.db, banned.userId as string, ctx.now());
    const bannedJoin = await banned.post<{ error: string }>('/api/tables/join');
    assert.ok([401, 403].includes(bannedJoin.status));

    const target = await createMember(ctx, 'Target', 'US');
    const reporter1 = await createMember(ctx, 'Reporter One', 'JP');
    const reporter2 = await createMember(ctx, 'Reporter Two', 'DE');
    const reporter3 = await createMember(ctx, 'Reporter Three', 'FR');

    ctx.advance(1_000);
    assert.equal((await target.post<JoinBody>('/api/tables/join')).body.status, 'waiting');
    ctx.advance(1_000);
    const firstPair = await reporter1.post<JoinBody>('/api/tables/join');
    assert.equal(firstPair.body.status, 'seated');
    assert.equal(
      (await reporter1.post(`/api/tables/${firstPair.body.table?.id}/report`)).status,
      200,
    );
    ctx.advance(TABLE_TTL_MS + 1_000);

    const targetJoin2 = await target.post<JoinBody>('/api/tables/join');
    assert.equal(targetJoin2.status, 200);
    assert.equal(targetJoin2.body.status, 'waiting');
    ctx.advance(1_000);
    const secondPair = await reporter2.post<JoinBody>('/api/tables/join');
    assert.equal(secondPair.body.status, 'seated');
    assert.equal(
      (await reporter2.post(`/api/tables/${secondPair.body.table?.id}/report`)).status,
      200,
    );
    ctx.advance(TABLE_TTL_MS + 1_000);

    const targetJoin3 = await target.post<JoinBody>('/api/tables/join');
    assert.equal(targetJoin3.status, 200);
    assert.equal(targetJoin3.body.status, 'waiting');
    ctx.advance(1_000);
    const thirdPair = await reporter3.post<JoinBody>('/api/tables/join');
    assert.equal(thirdPair.body.status, 'seated');
    assert.equal(
      (await reporter3.post(`/api/tables/${thirdPair.body.table?.id}/report`)).status,
      200,
    );

    const tablesBefore = countTables(ctx.db);
    const blockedJoin = await target.post<{ error: string }>('/api/tables/join');
    assert.equal(blockedJoin.status, 403);
    assert.ok(blockedJoin.body.error.length > 0);
    assert.equal(countTables(ctx.db), tablesBefore);
  });
});

test('partner answer stays hidden until both submit, then both see each other', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    const table = await pair(ctx, ada, ken);

    const adaText = 'I would spend the afternoon walking by the river.';
    const kenText = 'I would cook something slow and read on the sofa.';

    const adaSubmit = await ada.post<AnswerBody>(
      `/api/tables/${table.id}/answer`,
      answerPayload(adaText),
    );
    assert.equal(adaSubmit.status, 200);
    assert.equal(adaSubmit.body.table.mySubmitted, true);
    assert.equal(adaSubmit.body.table.partnerSubmitted, false);
    assert.equal(adaSubmit.body.table.revealed, false);
    assert.equal(adaSubmit.body.table.expired, false);
    assert.deepEqual(adaSubmit.body.table.myAnswer, { body: adaText, composeMs: 6_000 });
    assert.equal(adaSubmit.body.table.partnerAnswer, null);

    const kenBefore = await current(ken);
    assert.equal(kenBefore.status, 'seated');
    assert.equal(kenBefore.table?.mySubmitted, false);
    assert.equal(kenBefore.table?.partnerSubmitted, true);
    assert.equal(kenBefore.table?.revealed, false);
    assert.equal(kenBefore.table?.myAnswer, null);
    assert.equal(kenBefore.table?.partnerAnswer, null);

    const kenSubmit = await ken.post<AnswerBody>(
      `/api/tables/${table.id}/answer`,
      answerPayload(kenText),
    );
    assert.equal(kenSubmit.status, 200);
    assert.equal(kenSubmit.body.table.revealed, true);
    assert.equal(kenSubmit.body.table.mySubmitted, true);
    assert.equal(kenSubmit.body.table.partnerSubmitted, true);
    assert.deepEqual(kenSubmit.body.table.myAnswer, { body: kenText, composeMs: 6_000 });
    assert.deepEqual(kenSubmit.body.table.partnerAnswer, { body: adaText, composeMs: 6_000 });

    const adaAfter = await current(ada);
    assert.equal(adaAfter.table?.revealed, true);
    assert.deepEqual(adaAfter.table?.myAnswer, { body: adaText, composeMs: 6_000 });
    assert.deepEqual(adaAfter.table?.partnerAnswer, { body: kenText, composeMs: 6_000 });
    assert.equal(adaAfter.table?.meter, kenSubmit.body.table.meter);
  });
});

test('expired table never reveals and keeps only your own answer visible to you', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    const table = await pair(ctx, ada, ken);

    const adaText = 'My answer was written before the timer ran out.';
    const adaSubmit = await ada.post<AnswerBody>(
      `/api/tables/${table.id}/answer`,
      answerPayload(adaText),
    );
    assert.equal(adaSubmit.status, 200);

    ctx.advance(TABLE_TTL_MS + 1_000);

    const adaView = await current(ada);
    assert.equal(adaView.status, 'seated');
    assert.equal(adaView.table?.expired, true);
    assert.equal(adaView.table?.revealed, false);
    assert.deepEqual(adaView.table?.myAnswer, { body: adaText, composeMs: 6_000 });
    assert.equal(adaView.table?.partnerAnswer, null);

    const kenView = await current(ken);
    assert.equal(kenView.status, 'seated');
    assert.equal(kenView.table?.expired, true);
    assert.equal(kenView.table?.revealed, false);
    assert.equal(kenView.table?.mySubmitted, false);
    assert.equal(kenView.table?.partnerSubmitted, true);
    assert.equal(kenView.table?.myAnswer, null);
    assert.equal(kenView.table?.partnerAnswer, null);

    const lateSubmit = await ken.post<{ error: string }>(
      `/api/tables/${table.id}/answer`,
      answerPayload('A late answer tries to reveal the table after time ran out.'),
    );
    assert.equal(lateSubmit.status, 409);

    const adaAgain = await current(ada);
    assert.equal(adaAgain.table?.revealed, false);
    assert.equal(adaAgain.table?.partnerAnswer, null);
    const revealedRows = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM tables WHERE revealed_at IS NOT NULL')
      .get() as { n: number };
    assert.equal(Number(revealedRows.n), 0);

    ctx.advance(TABLE_RECENT_WINDOW_MS + 1_000);
    assert.equal((await current(ada)).status, 'none');
  });
});

test('drafts stay in memory, never touch the DB, and throttle to one accepted draft per 2 seconds', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    const table = await pair(ctx, ada, ken);

    const before = dbSnapshot(ctx.db);
    const longText = 'I would spend a quiet morning reading by the window.';

    const kenFirst = await ken.post<DraftBody>(`/api/tables/${table.id}/draft`, { text: longText });
    assert.equal(kenFirst.status, 200);
    assert.equal(kenFirst.body.meter, null);
    assert.equal(dbSnapshot(ctx.db), before);

    const adaFirst = await ada.post<DraftBody>(`/api/tables/${table.id}/draft`, { text: longText });
    assert.equal(adaFirst.status, 200);
    assert.equal(adaFirst.body.meter, 100);
    assert.equal(dbSnapshot(ctx.db), before);

    const throttled = await ada.post<DraftBody>(`/api/tables/${table.id}/draft`, {
      text: 'alpha bravo alpha bravo',
    });
    assert.equal(throttled.status, 200);
    assert.equal(throttled.body.meter, 100);
    assert.equal(dbSnapshot(ctx.db), before);

    const tooLong = await ada.post<{ error: string }>(`/api/tables/${table.id}/draft`, {
      text: 'x'.repeat(2001),
    });
    assert.equal(tooLong.status, 400);

    ctx.advance(TABLE_DRAFT_INTERVAL_MS);
    const kenSecond = await ken.post<DraftBody>(`/api/tables/${table.id}/draft`, {
      text: 'alpha bravo alpha bravo',
    });
    assert.equal(kenSecond.status, 200);
    assert.equal(typeof kenSecond.body.meter, 'number');
    assert.ok(Number(kenSecond.body.meter) < 50);

    const adaAccepted = await ada.post<DraftBody>(`/api/tables/${table.id}/draft`, {
      text: 'alpha bravo alpha bravo',
    });
    assert.equal(adaAccepted.status, 200);
    assert.equal(adaAccepted.body.meter, 100);
    assert.equal(dbSnapshot(ctx.db), before);
  });
});

test('with the real posting limits, a minute of typing keeps the meter live and Submit still works', async () => {
  await withServer(
    async (ctx) => {
      const ada = await createMember(ctx, 'Ada', 'US');
      const ken = await createMember(ctx, 'Ken', 'JP');
      const table = await pair(ctx, ada, ken);

      const words = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima';
      let last: DraftBody | null = null;
      for (let second = 0; second < 60; second += 1) {
        ctx.advance(TABLE_DRAFT_INTERVAL_MS);
        const text = `${words} ${second}`;
        const fromAda = await ada.post<DraftBody>(`/api/tables/${table.id}/draft`, { text });
        const fromKen = await ken.post<DraftBody>(`/api/tables/${table.id}/draft`, { text });
        assert.equal(fromAda.status, 200, `Ada's draft ${second} was refused`);
        assert.equal(fromKen.status, 200, `Ken's draft ${second} was refused`);
        last = fromKen.body;
      }
      assert.equal(typeof last?.meter, 'number');

      ctx.advance(1_000);
      const adaAnswer = await ada.post<AnswerBody>(`/api/tables/${table.id}/answer`, answerPayload(words));
      assert.equal(adaAnswer.status, 200);
      const kenAnswer = await ken.post<AnswerBody>(`/api/tables/${table.id}/answer`, answerPayload(words));
      assert.equal(kenAnswer.status, 200);
      assert.equal(kenAnswer.body.table.revealed, true);
    },
    { rateLimit: undefined, ipRateLimit: undefined },
  );
});

test('the country guess is members-only, comes from the request IP, and saves nothing', async () => {
  const seen: Array<string | undefined | null> = [];
  await withServer(
    async (ctx) => {
      const anonymous = new Client(ctx.baseUrl);
      assert.equal((await anonymous.get('/api/me/country-guess')).status, 401);

      const member = await createMember(ctx, 'Nomad');
      const guess = await member.get<{ country: string | null }>('/api/me/country-guess');
      assert.equal(guess.status, 200);
      assert.equal(guess.body.country, 'IN');
      assert.ok(seen.length > 0 && typeof seen[0] === 'string' && seen[0].length > 0);
      assert.equal((await member.get<{ country: string | null }>('/api/me')).body.country ?? null, null);
    },
    {
      countryForIp: (ip) => {
        seen.push(ip);
        return 'IN';
      },
    },
  );
});

test('draft meter is null under 20 characters and rounded to tens', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    const table = await pair(ctx, ada, ken);

    const shortAda = await ada.post<DraftBody>(`/api/tables/${table.id}/draft`, {
      text: 'too short',
    });
    assert.equal(shortAda.status, 200);
    assert.equal(shortAda.body.meter, null);

    ctx.advance(TABLE_DRAFT_INTERVAL_MS);
    const shortKen = await ken.post<DraftBody>(`/api/tables/${table.id}/draft`, {
      text: 'also short',
    });
    assert.equal(shortKen.body.meter, null);

    ctx.advance(TABLE_DRAFT_INTERVAL_MS);
    const longAda = await ada.post<DraftBody>(`/api/tables/${table.id}/draft`, {
      text: 'alpha bravo alpha bravo',
    });
    assert.equal(longAda.body.meter, null);

    ctx.advance(TABLE_DRAFT_INTERVAL_MS);
    const longKen = await ken.post<DraftBody>(`/api/tables/${table.id}/draft`, {
      text: 'alpha bravo alpha bravo',
    });
    assert.equal(longKen.body.meter, 100);
    assert.equal(Number(longKen.body.meter) % 10, 0);
  });
});

test('reporting hides the partner answer from the reporter only', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    const table = await pair(ctx, ada, ken);
    const adaText = 'My answer to the table prompt is here.';
    const kenText = 'My partner answer to the table prompt is here.';
    await ada.post(`/api/tables/${table.id}/answer`, answerPayload(adaText));
    await ken.post(`/api/tables/${table.id}/answer`, answerPayload(kenText));

    const before = await current(ada);
    assert.deepEqual(before.table?.partnerAnswer, { body: kenText, composeMs: 6_000 });

    const report = await ada.post<{ reported: boolean }>(`/api/tables/${table.id}/report`);
    assert.equal(report.status, 200);
    assert.deepEqual(report.body, { reported: true });

    const after = await current(ada);
    assert.equal(after.table?.revealed, true);
    assert.deepEqual(after.table?.myAnswer, { body: adaText, composeMs: 6_000 });
    assert.equal(after.table?.partnerAnswer, null);

    const kenView = await current(ken);
    assert.deepEqual(kenView.table?.partnerAnswer, { body: adaText, composeMs: 6_000 });

    const duplicate = await ada.post<{ reported: boolean }>(`/api/tables/${table.id}/report`);
    assert.deepEqual(duplicate.body, { reported: true });

    const kenSeat = ctx.db
      .prepare('SELECT id FROM table_seats WHERE table_id = ? AND user_id = ?')
      .get(table.id, ken.userId) as { id: number };
    const reports = ctx.db
      .prepare(
        `SELECT item_type AS itemType, item_id AS itemId, user_id AS userId
           FROM reports WHERE item_type = 'table_seat'`,
      )
      .all() as unknown as Array<{ itemType: string; itemId: number; userId: string }>;
    assert.equal(reports.length, 1);
    assert.equal(reports[0]?.itemType, 'table_seat');
    assert.equal(Number(reports[0]?.itemId), Number(kenSeat.id));
    assert.equal(reports[0]?.userId, ada.userId);
  });
});

test('table responses never contain the partner user id or display name', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Alice Legendary Name', 'US');
    const ken = await createMember(ctx, 'Bob Secretive Name', 'JP');
    const payloads: string[] = [];
    const record = <T>(response: { status: number; body: T }): { status: number; body: T } => {
      payloads.push(JSON.stringify(response.body));
      return response;
    };

    ctx.advance(1_000);
    record(await ada.post<JoinBody>('/api/tables/join'));
    ctx.advance(1_000);
    const paired = record(await ken.post<JoinBody>('/api/tables/join'));
    const table = paired.body.table;
    assert.ok(table);
    record(await ada.get('/api/tables/current'));
    record(await ken.get('/api/tables/current'));
    record(await ada.post<DraftBody>(`/api/tables/${table.id}/draft`, { text: 'short' }));
    record(await ken.post<DraftBody>(`/api/tables/${table.id}/draft`, { text: 'short' }));
    record(
      await ada.post<AnswerBody>(
        `/api/tables/${table.id}/answer`,
        answerPayload('A private answer shared only after both submit.'),
      ),
    );
    record(await ken.get('/api/tables/current'));
    record(
      await ken.post<AnswerBody>(
        `/api/tables/${table.id}/answer`,
        answerPayload('A partner answer that stays private until the reveal.'),
      ),
    );
    record(await ada.get('/api/tables/current'));
    record(await ada.post<{ reported: boolean }>(`/api/tables/${table.id}/report`));
    record(await ada.get('/api/tables/current'));

    const combined = payloads.join('\n');
    assert.ok(!combined.includes(ada.userId as string));
    assert.ok(!combined.includes(ken.userId as string));
    assert.ok(!combined.includes('Alice Legendary Name'));
    assert.ok(!combined.includes('Bob Secretive Name'));
  });
});

test('concurrent joins never seat one person at two tables', async () => {
  await withServer(async (ctx) => {
    const ada = await createMember(ctx, 'Ada', 'US');
    const ken = await createMember(ctx, 'Ken', 'JP');
    const mia = await createMember(ctx, 'Mia', 'DE');
    assert.equal((await ada.post<JoinBody>('/api/tables/join')).body.status, 'waiting');

    const [kenJoin, miaJoin] = await Promise.all([
      ken.post<JoinBody>('/api/tables/join'),
      mia.post<JoinBody>('/api/tables/join'),
    ]);
    assert.equal(kenJoin.status, 200);
    assert.equal(miaJoin.status, 200);
    const seated = [kenJoin, miaJoin].filter((result) => result.body.status === 'seated');
    const waiting = [kenJoin, miaJoin].filter((result) => result.body.status === 'waiting');
    assert.equal(seated.length, 1);
    assert.equal(waiting.length, 1);

    const adaSeats = ctx.db
      .prepare('SELECT table_id AS tableId FROM table_seats WHERE user_id = ?')
      .all(ada.userId) as unknown as Array<{ tableId: string }>;
    assert.equal(adaSeats.length, 1);
    const seats = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM table_seats WHERE table_id = ?')
      .get(adaSeats[0]?.tableId) as { n: number };
    assert.equal(Number(seats.n), 2);
    assert.equal(countTables(ctx.db), 1);
  });
});
