import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type {
  MePosts,
  ReportResult,
  WallAnswer,
  WallPage,
  WallPrompt,
  WallUser,
} from '../types.ts';
import { createRootInvites } from './accounts.ts';
import { createApp, type RateLimitOptions } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, fakeResponse } from './fakePasskeys.ts';

interface TestServer {
  baseUrl: string;
  db: DatabaseSync;
  close: () => Promise<void>;
}

async function startServer(options: { rateLimit?: RateLimitOptions } = {}): Promise<TestServer> {
  const db = createDatabase(':memory:');
  const app = createApp({ db, passkeys: fakePasskeys(), authRateLimit: { max: 10_000 }, ...options });
  const server: Server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;

  return {
    db,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      db.close();
    },
  };
}

class WallClient {
  private cookie: string | null = null;

  /** Set once the client has joined, for checking that ids never leak. */
  userId: string | null = null;

  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  setCookie(cookie: string | null): void {
    this.cookie = cookie;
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

  async getJson<T>(path: string): Promise<{ status: number; body: T }> {
    const response = await this.request(path);
    return { status: response.status, body: (await response.json()) as T };
  }

  async postJson<T>(path: string, body: unknown): Promise<{ status: number; body: T }> {
    const response = await this.request(path, { method: 'POST', body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as T };
  }

  async deleteJson<T>(path: string): Promise<{ status: number; body: T }> {
    const response = await this.request(path, { method: 'DELETE' });
    return { status: response.status, body: (await response.json()) as T };
  }

  postRaw(path: string, raw: string): Promise<Response> {
    return this.request(path, { method: 'POST', body: raw });
  }
}

function postBody(text: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    text,
    anonymous: false,
    composeMs: 5_000,
    keystrokes: text.length,
    ...overrides,
  };
}

let memberCount = 0;

/** Joins with a fresh operator invite and a (fake) passkey, leaving the client signed in. */
async function createNamedUser(server: TestServer, displayName: string): Promise<WallClient> {
  const client = new WallClient(server.baseUrl);
  const [inviteCode] = createRootInvites(server.db, 1, Date.now());
  const started = await client.postJson<{ ceremonyId: string; options: unknown }>(
    '/api/auth/register/options',
    { inviteCode, displayName, adult: true, acceptTerms: true },
  );
  assert.equal(started.status, 200);
  memberCount += 1;
  const credentialId = `credential-${memberCount}`;
  const joined = await client.postJson<WallUser>('/api/auth/register/verify', {
    ceremonyId: started.body.ceremonyId,
    response: fakeResponse(credentialId, started.body.options),
  });
  assert.equal(joined.status, 201);
  const row = server.db.prepare('SELECT user_id AS userId FROM credentials WHERE id = ?').get(credentialId) as {
    userId: string;
  };
  client.userId = row.userId;
  return client;
}

function createMember(server: TestServer): Promise<WallClient> {
  return createNamedUser(server, `Member ${memberCount + 1}`);
}

test('GET /api/me says signed out until you join, then carries your name', async () => {
  const server = await startServer();
  try {
    const reader = new WallClient(server.baseUrl);
    const first = await reader.getJson<WallUser>('/api/me');
    assert.equal(first.status, 200);
    assert.deepEqual(first.body, { signedIn: false, displayName: null, invitesLeft: 0, country: null });

    const refused = await reader.postJson<{ error: string }>('/api/me', { displayName: 'Ada' });
    assert.equal(refused.status, 401);

    const client = await createNamedUser(server, 'Ada');
    const me = await client.getJson<WallUser>('/api/me');
    assert.deepEqual(me.body, { signedIn: true, displayName: 'Ada', invitesLeft: 5, needsAgreement: false, country: null });
    assert.ok(!JSON.stringify(me.body).includes(String(client.userId)), 'the API never hands out user ids');

    const renamed = await client.postJson<WallUser>('/api/me', { displayName: '  Ada L.  ' });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.displayName, 'Ada L.');

    const blank = await client.postJson<{ error: string }>('/api/me', { displayName: '   ' });
    assert.equal(blank.status, 400);
    assert.ok(blank.body.error.length > 0);

    const tooLong = await client.postJson<{ error: string }>('/api/me', { displayName: 'a'.repeat(41) });
    assert.equal(tooLong.status, 400);

    const forged = new WallClient(server.baseUrl);
    forged.setCookie('tt_session=not-a-real-session');
    const replaced = await forged.getJson<WallUser>('/api/me');
    assert.equal(replaced.body.signedIn, false);
  } finally {
    await server.close();
  }
});

test('new prompts are authored by the display name, or Someone when unnamed', async () => {
  const server = await startServer();
  try {
    // Only pre-launch accounts can lack a name now; they show as "Someone".
    const anonymousUser = await createMember(server);
    server.db.prepare('UPDATE users SET display_name = NULL WHERE id = ?').run(anonymousUser.userId);
    const unnamed = await anonymousUser.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('What is your favourite kind of tea?'),
    );
    assert.equal(unnamed.status, 201);
    assert.equal(unnamed.body.prompt.author, 'Someone');
    assert.equal(unnamed.body.prompt.anonymous, false);
    assert.deepEqual(unnamed.body.prompt.answers, []);
    assert.equal(unnamed.body.prompt.answerCount, 0);

    const ada = await createNamedUser(server, 'Ada');
    const named = await ada.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('Which kettle do you trust the most?'),
    );
    assert.equal(named.body.prompt.author, 'Ada');

    const wall = await new WallClient(server.baseUrl).getJson<WallPage>('/api/wall');
    assert.deepEqual(
      wall.body.prompts.map((prompt) => prompt.id),
      [named.body.prompt.id, unnamed.body.prompt.id],
    );
  } finally {
    await server.close();
  }
});

test('anonymous prompts and answers never leak identity', async () => {
  const server = await startServer();
  try {
    const alice = await createNamedUser(server, 'Alice Named');

    const anonPrompt = await alice.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('Anonymous question about ordinary Tuesdays?', { anonymous: true }),
    );
    assert.equal(anonPrompt.status, 201);
    assert.equal(anonPrompt.body.prompt.author, 'Anonymous');
    assert.equal(anonPrompt.body.prompt.anonymous, true);
    assert.ok(!JSON.stringify(anonPrompt.body).includes(String(alice.userId)));
    assert.ok(!JSON.stringify(anonPrompt.body).includes('Alice Named'));

    const bob = await createNamedUser(server, 'Bob Builder');
    const anonAnswer = await bob.postJson<{ answer: WallAnswer }>(
      `/api/prompts/${anonPrompt.body.prompt.id}/answers`,
      postBody('An anonymous answer about Tuesdays.', { anonymous: true }),
    );
    assert.equal(anonAnswer.status, 201);
    assert.equal(anonAnswer.body.answer.author, 'Anonymous');
    assert.equal(anonAnswer.body.answer.anonymous, true);

    const reader = new WallClient(server.baseUrl);
    const wall = await reader.getJson<WallPage>('/api/wall');
    const raw = JSON.stringify(wall.body);
    assert.ok(!raw.includes(String(alice.userId)), 'prompt author id leaked');
    assert.ok(!raw.includes('Alice Named'), 'prompt author name leaked');
    assert.ok(!raw.includes(String(bob.userId)), 'answer author id leaked');
    assert.ok(!raw.includes('Bob Builder'), 'answer author name leaked');

    const visiblePrompt = wall.body.prompts.find((prompt) => prompt.id === anonPrompt.body.prompt.id);
    assert.equal(visiblePrompt?.author, 'Anonymous');
    assert.equal(visiblePrompt?.answers.length, 1);
    assert.equal(visiblePrompt?.answers[0]?.author, 'Anonymous');
    assert.equal(visiblePrompt?.answerCount, 1);

    const namedPrompt = await alice.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('What tea do you drink in the morning?'),
    );
    const namedWall = await reader.getJson<WallPage>('/api/wall');
    const namedOnWall = namedWall.body.prompts.find(
      (prompt) => prompt.id === namedPrompt.body.prompt.id,
    );
    assert.equal(namedOnWall?.author, 'Alice Named');
    assert.equal(namedOnWall?.anonymous, false);
  } finally {
    await server.close();
  }
});

test('three distinct reports hide a prompt, two do not, duplicates count once', async () => {
  const server = await startServer();
  try {
    const author = await createNamedUser(server, 'Author');
    const created = await author.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('A question that will be reported soon?'),
    );
    const promptId = created.body.prompt.id;

    const reporters = [await createMember(server), await createMember(server)];
    const firstReport = await reporters[0].postJson<ReportResult>('/api/reports', {
      itemType: 'prompt',
      itemId: promptId,
    });
    assert.equal(firstReport.status, 200);
    assert.deepEqual(firstReport.body, { hidden: false, reportCount: 1 });

    await reporters[1].postJson<ReportResult>('/api/reports', { itemType: 'prompt', itemId: promptId });

    const afterTwo = await new WallClient(server.baseUrl).getJson<WallPage>('/api/wall');
    assert.ok(afterTwo.body.prompts.some((prompt) => prompt.id === promptId));

    const duplicate = await reporters[0].postJson<ReportResult>('/api/reports', {
      itemType: 'prompt',
      itemId: promptId,
    });
    assert.equal(duplicate.body.reportCount, 2);
    assert.equal(duplicate.body.hidden, false);

    const third = await (await createMember(server)).postJson<ReportResult>('/api/reports', {
      itemType: 'prompt',
      itemId: promptId,
    });
    assert.deepEqual(third.body, { hidden: true, reportCount: 3 });

    const afterThree = await new WallClient(server.baseUrl).getJson<WallPage>('/api/wall');
    assert.ok(!afterThree.body.prompts.some((prompt) => prompt.id === promptId));

    const ownPosts = await author.getJson<MePosts>('/api/me/posts');
    const hiddenOwn = ownPosts.body.prompts.find((prompt) => prompt.id === promptId);
    assert.ok(hiddenOwn);
    assert.equal(hiddenOwn?.hidden, true);

    const answerOnHidden = await author.postJson<{ error: string }>(
      `/api/prompts/${promptId}/answers`,
      postBody('Answering a hidden prompt should fail.'),
    );
    assert.equal(answerOnHidden.status, 404);

    const missingReport = await author.postJson<{ error: string }>('/api/reports', {
      itemType: 'prompt',
      itemId: 999_999,
    });
    assert.equal(missingReport.status, 404);
  } finally {
    await server.close();
  }
});

test('three distinct reports remove an answer from its prompt', async () => {
  const server = await startServer();
  try {
    const author = await createNamedUser(server, 'Questioner');
    const created = await author.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('Which ordinary thing do you miss most?'),
    );
    const promptId = created.body.prompt.id;

    const answerer = await createNamedUser(server, 'Answerer');
    const answer = await answerer.postJson<{ answer: WallAnswer }>(
      `/api/prompts/${promptId}/answers`,
      postBody('I miss the corner shop that closed down.'),
    );
    assert.equal(answer.status, 201);
    const answerId = answer.body.answer.id;

    await (await createMember(server)).postJson<ReportResult>('/api/reports', {
      itemType: 'answer',
      itemId: answerId,
    });
    await (await createMember(server)).postJson<ReportResult>('/api/reports', {
      itemType: 'answer',
      itemId: answerId,
    });

    const afterTwo = await new WallClient(server.baseUrl).getJson<WallPage>('/api/wall');
    const promptAfterTwo = afterTwo.body.prompts.find((prompt) => prompt.id === promptId);
    assert.equal(promptAfterTwo?.answers.length, 1);
    assert.equal(promptAfterTwo?.answerCount, 1);

    const third = await (await createMember(server)).postJson<ReportResult>('/api/reports', {
      itemType: 'answer',
      itemId: answerId,
    });
    assert.deepEqual(third.body, { hidden: true, reportCount: 3 });

    const afterThree = await new WallClient(server.baseUrl).getJson<WallPage>('/api/wall');
    const promptAfterThree = afterThree.body.prompts.find((prompt) => prompt.id === promptId);
    assert.ok(promptAfterThree);
    assert.deepEqual(promptAfterThree?.answers, []);
    assert.equal(promptAfterThree?.answerCount, 0);

    const ownPosts = await answerer.getJson<MePosts>('/api/me/posts');
    assert.ok(ownPosts.body.answers.some((own) => own.id === answerId));
  } finally {
    await server.close();
  }
});

test('wall pagination is newest first, exclusive and ends with nextBefore null', async () => {
  const server = await startServer();
  try {
    const author = await createMember(server);
    const createdIds: number[] = [];
    for (let index = 0; index < 7; index += 1) {
      const created = await author.postJson<{ prompt: WallPrompt }>(
        '/api/prompts',
        postBody(`Prompt number ${index} about ordinary things?`),
      );
      assert.equal(created.status, 201);
      createdIds.push(created.body.prompt.id);
    }
    const expected = [...createdIds].reverse();

    const first = await author.getJson<WallPage>('/api/wall?limit=3');
    assert.deepEqual(
      first.body.prompts.map((prompt) => prompt.id),
      expected.slice(0, 3),
    );
    assert.equal(first.body.nextBefore, expected[2]);

    const second = await author.getJson<WallPage>(`/api/wall?limit=3&before=${first.body.nextBefore}`);
    assert.deepEqual(
      second.body.prompts.map((prompt) => prompt.id),
      expected.slice(3, 6),
    );
    assert.ok(second.body.prompts.every((prompt) => prompt.id < Number(first.body.nextBefore)));
    assert.equal(second.body.nextBefore, expected[5]);

    const third = await author.getJson<WallPage>(`/api/wall?limit=3&before=${second.body.nextBefore}`);
    assert.deepEqual(
      third.body.prompts.map((prompt) => prompt.id),
      expected.slice(6),
    );
    assert.equal(third.body.nextBefore, null);

    const seen = [first, second, third].flatMap((page) => page.body.prompts.map((prompt) => prompt.id));
    assert.equal(seen.length, 7);
    assert.equal(new Set(seen).size, 7);

    const clamped = await author.getJson<WallPage>('/api/wall?limit=999');
    assert.equal(clamped.body.prompts.length, 7);
    assert.equal(clamped.body.nextBefore, null);

    const invalidBefore = await author.getJson<{ error: string }>('/api/wall?before=nope');
    assert.equal(invalidBefore.status, 400);
  } finally {
    await server.close();
  }
});

test('me/posts lists own anonymous posts and answers with their prompt text', async () => {
  const server = await startServer();
  try {
    const alice = await createNamedUser(server, 'Alice Named');

    const named = await alice.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('My named question about kettles?'),
    );
    const anon = await alice.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('My anonymous question about kettles?', { anonymous: true }),
    );

    const bob = await createNamedUser(server, 'Bob Builder');
    const bobPromptText = 'What is the best kettle for tea?';
    const bobPrompt = await bob.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody(bobPromptText),
    );

    const ownAnswer = await alice.postJson<{ answer: WallAnswer }>(
      `/api/prompts/${bobPrompt.body.prompt.id}/answers`,
      postBody('A quiet answer about kettles and tea.', { anonymous: true }),
    );
    assert.equal(ownAnswer.status, 201);

    const posts = await alice.getJson<MePosts>('/api/me/posts');
    assert.equal(posts.status, 200);
    const promptIds = posts.body.prompts.map((prompt) => prompt.id);
    assert.deepEqual(promptIds, [anon.body.prompt.id, named.body.prompt.id]);

    const anonymousOwn = posts.body.prompts.find((prompt) => prompt.id === anon.body.prompt.id);
    assert.equal(anonymousOwn?.author, 'Anonymous');
    assert.equal(anonymousOwn?.anonymous, true);
    assert.equal(anonymousOwn?.hidden, false);

    const answer = posts.body.answers.find((item) => item.id === ownAnswer.body.answer.id);
    assert.ok(answer);
    assert.equal(answer?.promptId, bobPrompt.body.prompt.id);
    assert.equal(answer?.promptText, bobPromptText);
    assert.equal(answer?.author, 'Anonymous');
    assert.equal(answer?.anonymous, true);

    const raw = JSON.stringify(posts.body);
    assert.ok(!raw.includes(String(alice.userId)));
    assert.ok(!raw.includes(String(bob.userId)));
    assert.ok(!raw.includes('Bob Builder'));
  } finally {
    await server.close();
  }
});

test('members delete their own answers; others and signed-out visitors get 404/401', async () => {
  const server = await startServer();
  try {
    const alice = await createMember(server);
    const bob = await createMember(server);
    const prompt = await alice.postJson<{ prompt: WallPrompt }>('/api/prompts', postBody('A question about kettles?'));
    const promptId = prompt.body.prompt.id;
    const answer = await bob.postJson<{ answer: WallAnswer }>(
      `/api/prompts/${promptId}/answers`,
      postBody('An answer about kettles and tea.', { anonymous: true }),
    );
    const answerId = answer.body.answer.id;
    await alice.postJson('/api/reports', { itemType: 'answer', itemId: answerId });

    const signedOut = new WallClient(server.baseUrl);
    assert.equal((await signedOut.deleteJson(`/api/answers/${answerId}`)).status, 401);
    // The prompt's author cannot delete someone else's answer, and cannot learn whose it is.
    const notYours = await alice.deleteJson<{ error: string }>(`/api/answers/${answerId}`);
    assert.equal(notYours.status, 404);
    assert.equal(notYours.body.error, 'Answer not found.');
    assert.equal((await bob.deleteJson('/api/answers/not-a-number')).status, 404);

    const deleted = await bob.deleteJson<{ deleted: boolean }>(`/api/answers/${answerId}`);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.deleted, true);
    assert.equal((await bob.deleteJson(`/api/answers/${answerId}`)).status, 404);

    const wall = await alice.getJson<WallPage>('/api/wall');
    const onWall = wall.body.prompts.find((item) => item.id === promptId);
    assert.equal(onWall?.answerCount, 0);
    assert.equal((await bob.getJson<MePosts>('/api/me/posts')).body.answers.length, 0);
    const reports = server.db
      .prepare("SELECT COUNT(*) AS n FROM reports WHERE item_type = 'answer' AND item_id = ?")
      .get(answerId) as { n: number };
    assert.equal(Number(reports.n), 0);
  } finally {
    await server.close();
  }
});

test('deleting your own prompt removes it, every answer under it, and their reports', async () => {
  const server = await startServer();
  try {
    const alice = await createMember(server);
    const bob = await createMember(server);
    const kept = await alice.postJson<{ prompt: WallPrompt }>('/api/prompts', postBody('A question that stays?'));
    const doomed = await alice.postJson<{ prompt: WallPrompt }>('/api/prompts', postBody('A question that goes?'));
    const doomedId = doomed.body.prompt.id;
    await bob.postJson(`/api/prompts/${doomedId}/answers`, postBody('First answer that goes away.'));
    await alice.postJson(`/api/prompts/${doomedId}/answers`, postBody('Second answer that goes away.'));
    const keptAnswer = await bob.postJson<{ answer: WallAnswer }>(
      `/api/prompts/${kept.body.prompt.id}/answers`,
      postBody('An answer that stays put.'),
    );
    await bob.postJson('/api/reports', { itemType: 'prompt', itemId: doomedId });

    assert.equal((await bob.deleteJson(`/api/prompts/${doomedId}`)).status, 404);

    const deleted = await alice.deleteJson<{ deleted: boolean; answersRemoved: number }>(`/api/prompts/${doomedId}`);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body, { deleted: true, answersRemoved: 2 });
    assert.equal((await alice.deleteJson(`/api/prompts/${doomedId}`)).status, 404);

    const wall = await bob.getJson<WallPage>('/api/wall');
    assert.deepEqual(
      wall.body.prompts.map((item) => item.id),
      [kept.body.prompt.id],
    );
    assert.deepEqual(wall.body.prompts[0]?.answers.map((item) => item.id), [keptAnswer.body.answer.id]);
    assert.equal((await bob.getJson<MePosts>('/api/me/posts')).body.answers.length, 1);
    assert.equal(
      (await bob.postJson(`/api/prompts/${doomedId}/answers`, postBody('Too late to answer this one.'))).status,
      404,
    );
    const leftovers = server.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM answers WHERE prompt_id = ?) AS answers,
                (SELECT COUNT(*) FROM reports) AS reports`,
      )
      .get(doomedId) as { answers: number; reports: number };
    assert.deepEqual({ answers: Number(leftovers.answers), reports: Number(leftovers.reports) }, { answers: 0, reports: 0 });
  } finally {
    await server.close();
  }
});

test('invalid input is rejected with JSON errors', async () => {
  const server = await startServer({ rateLimit: { max: 100 } });
  try {
    const client = await createMember(server);

    const health = await client.getJson<{ ok: boolean }>('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { ok: true });

    const tooShort = await client.postJson<{ error: string }>('/api/prompts', postBody('x'));
    assert.equal(tooShort.status, 400);
    assert.match(tooShort.body.error, /between 2 and 280/);

    const tooLong = await client.postJson<{ error: string }>(
      '/api/prompts',
      postBody('a'.repeat(281)),
    );
    assert.equal(tooLong.status, 400);

    const pasted = await client.postJson<{ error: string }>(
      '/api/prompts',
      postBody('This whole question was clearly pasted in.', { keystrokes: 2 }),
    );
    assert.equal(pasted.status, 400);

    const badKeystrokes = await client.postJson<{ error: string }>(
      '/api/prompts',
      postBody('A perfectly ordinary question?', { keystrokes: 7.5 }),
    );
    assert.equal(badKeystrokes.status, 400);

    const badAnonymous = await client.postJson<{ error: string }>(
      '/api/prompts',
      postBody('Another ordinary question?', { anonymous: 'yes' }),
    );
    assert.equal(badAnonymous.status, 400);

    const badCompose = await client.postJson<{ error: string }>(
      '/api/prompts',
      postBody('Another ordinary question?', { composeMs: 24 * 60 * 60 * 1000 + 1 }),
    );
    assert.equal(badCompose.status, 400);

    const valid = await client.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('A valid question with sane keystrokes?', { keystrokes: 100 }),
    );
    assert.equal(valid.status, 201);

    const shortAnswer = await client.postJson<{ error: string }>(
      `/api/prompts/${valid.body.prompt.id}/answers`,
      postBody('x'),
    );
    assert.equal(shortAnswer.status, 400);

    const missingPrompt = await client.postJson<{ error: string }>(
      '/api/prompts/999999/answers',
      postBody('An answer to a prompt that is not there.'),
    );
    assert.equal(missingPrompt.status, 404);

    const badItemType = await client.postJson<{ error: string }>('/api/reports', {
      itemType: 'user',
      itemId: 1,
    });
    assert.equal(badItemType.status, 400);

    const malformed = await client.postRaw('/api/prompts', '{"text": ');
    assert.equal(malformed.status, 400);
    const malformedBody = (await malformed.json()) as { error: string };
    assert.match(malformedBody.error, /JSON/);

    const unknownRoute = await client.getJson<{ error: string }>('/api/nope');
    assert.equal(unknownRoute.status, 404);
  } finally {
    await server.close();
  }
});

test('write routes are rate limited per user', async () => {
  const server = await startServer({ rateLimit: { max: 2, windowMs: 60_000 } });
  try {
    const client = await createMember(server);
    for (let index = 0; index < 2; index += 1) {
      const allowed = await client.postJson<{ prompt: WallPrompt }>(
        '/api/prompts',
        postBody(`Rate limited prompt number ${index}?`),
      );
      assert.equal(allowed.status, 201);
    }

    const limited = await client.postJson<{ error: string }>(
      '/api/prompts',
      postBody('One prompt too many for this minute?'),
    );
    assert.equal(limited.status, 429);
    assert.ok(limited.body.error.length > 0);

    const retryAfter = await client.request('/api/prompts', {
      method: 'POST',
      body: JSON.stringify(postBody('Another prompt too many?')),
    });
    assert.equal(retryAfter.status, 429);
    assert.ok(Number(retryAfter.headers.get('retry-after')) >= 1);

    const otherUser = await createMember(server);
    const allowed = await otherUser.postJson<{ prompt: WallPrompt }>(
      '/api/prompts',
      postBody('Another visitor is still welcome?'),
    );
    assert.equal(allowed.status, 201);
  } finally {
    await server.close();
  }
});
