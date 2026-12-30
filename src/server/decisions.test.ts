/** The decision features through the real HTTP routes (spec 010). The model is a stand-in; nothing leaves this machine. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createRootInvites } from './accounts.ts';
import { createApp } from './app.ts';
import { createDatabase } from './db.ts';
import type { Decide, DecisionFeature } from './decide.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import { clearFlag, listFlagged } from './wallReview.ts';

type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
interface Ctx {
  db: DatabaseSync;
  reviewed: () => Promise<void>;
  member: (name: string) => Promise<{ id: string; call: Call }>;
}

/** Answers each question with whatever the test's rule says, and keeps what it was sent. */
function standIn(score: (instructions: string, input: string) => number) {
  const sent: string[] = [];
  const state = { down: false };
  const decide: Decide = async (input, questions) => {
    if (state.down) throw new Error('down');
    sent.push(input);
    return Object.fromEntries(
      Object.entries(questions).map(([key, question]) => {
        sent.push(question.instructions);
        return [key, question.type === 'choice' ? { choice: 'animals' } : { score: score(question.instructions, input) }];
      }),
    );
  };
  return { decide, sent, state };
}

async function withServer(decide: Decide, features: DecisionFeature[], run: (ctx: Ctx) => Promise<void>): Promise<void> {
  const db = createDatabase(':memory:');
  const many = { max: 100_000 };
  const app = createApp({
    db, passkeys: fakePasskeys(), decisions: { decide, features: new Set(features) },
    rateLimit: many, ipRateLimit: many, reportRateLimit: many, authRateLimit: many,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run({
      db,
      reviewed: () => app.locals.reviewIdle(),
      member: async (name) => {
        const { cookie, credentialId } = await joinWithInvite(url, createRootInvites(db, 1, Date.now())[0], name);
        const { id } = db.prepare('SELECT user_id AS id FROM credentials WHERE id = ?').get(credentialId) as { id: string };
        const call: Call = async (method, path, body) => {
          const response = await fetch(url + path, {
            method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
          });
          return { status: response.status, body: await response.json() };
        };
        assert.equal((await call('POST', '/api/me', { country: 'IN' })).status, 200);
        return { id, call };
      },
    });
  } finally {
    await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    db.close();
  }
}

const typed = (text: string) => ({ text, composeMs: 9_000, keystrokes: text.length, spokenMs: 0, spokenChars: 0 });
const post = (text: string, anonymous = false) => ({ ...typed(text), anonymous });

/** Gives a member a map without asking anyone anything. */
function giveMap(db: DatabaseSync, userId: string, quotes: string[], reading: boolean): void {
  db.prepare('INSERT INTO love_maps (user_id, created_at, updated_at, reading) VALUES (?, 1, 1, ?)').run(userId, reading ? 1 : 0);
  const insert = db.prepare("INSERT INTO love_nodes (user_id, concept, label, category, quote) VALUES (?, ?, ?, 'Quirks', ?)");
  for (const quote of quotes) insert.run(userId, quote, quote, quote);
}

test('an overlap link finds a shared meaning only between two members who turned reading on', async () => {
  const model = standIn((text) => Number(text.includes('dog person') && text.includes('labrador')) * 1.8);
  await withServer(model.decide, ['matching'], async ({ db, member }) => {
    const [asha, ben] = [await member('Asha'), await member('Ben')];
    giveMap(db, asha.id, ['definitely a dog person', 'I fold maps wrong', 'I whistle in lifts'], true);
    giveMap(db, ben.id, ['I miss my labrador', 'my umbrella has a name', 'corks in every drawer'], false);
    const token = (await asha.call('POST', '/api/love-map/link', { on: true })).body.map.shareToken;
    const shared = async () => (await ben.call('POST', `/api/overlap/${token}`, { useMyMap: true })).body.shared;
    assert.deepEqual(await shared(), []);
    assert.deepEqual(model.sent, []);
    db.prepare('UPDATE love_maps SET reading = 1').run();
    model.state.down = true;
    assert.deepEqual(await shared(), [], 'the words decide while the model is down');
    model.state.down = false;
    assert.deepEqual(await shared(), [{ mine: 'I miss my labrador', theirs: 'definitely a dog person', category: 'Quirks' }]);
  });
});

test('a harmful post is noted for a person, and nothing else happens to it or its writer', async () => {
  const model = standIn((text, input) => (input.includes('pathetic') && text.includes('insult') ? 1.9 : 0.1));
  await withServer(model.decide, ['wall-review'], async ({ db, member, reviewed }) => {
    const [asha, ben] = [await member('Asha'), await member('Ben')];
    const { prompt } = (await asha.call('POST', '/api/prompts', post('What do you do on Sundays?'))).body;
    const reply = await ben.call('POST', `/api/prompts/${prompt.id}/answers`, post('You are all pathetic', true));
    assert.equal(reply.status, 201);
    assert.ok(!JSON.stringify(reply.body).includes('insult'), 'the writer is not told');
    await reviewed();
    const [flag, ...others] = listFlagged(db);
    assert.deepEqual([flag.type, flag.id, flag.kind, others.length], ['answer', reply.body.answer.id, 'insult', 0]);
    for (const secret of [ben.id, 'Ben', 'anonym']) assert.ok(!model.sent.join('\n').includes(secret), secret);

    const wall = (await asha.call('GET', '/api/wall')).body;
    assert.equal(wall.prompts[0].answers[0].text, 'You are all pathetic');
    assert.ok(!JSON.stringify(wall).includes('insult'));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports').get()!.n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE banned_at IS NOT NULL').get()!.n, 0);

    assert.equal(clearFlag(db, 'answer', flag.id, 1), true);
    assert.deepEqual(listFlagged(db), []);
    await ben.call('DELETE', `/api/answers/${flag.id}`);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM wall_flags').get()!.n, 0, 'the note goes with the post');

    model.state.down = true;
    assert.equal((await ben.call('POST', `/api/prompts/${prompt.id}/answers`, post('You are pathetic'))).status, 201);
    await reviewed();
    assert.deepEqual(listFlagged(db), []);
  });
});

test('suggested questions follow the map, leave out what is answered or their own, and fall back to the wall’s order', async () => {
  const model = standIn((text) => (text.includes('bread') ? 2.8 : 0.5));
  await withServer(model.decide, ['wall-order'], async ({ db, member }) => {
    const [asha, ben] = [await member('Asha'), await member('Ben')];
    const ids: number[] = [];
    for (const text of ['Who bakes their own bread?', 'What is your favourite bridge?', 'What do you whistle?', 'Is bread a meal?']) {
      ids.push((await ben.call('POST', '/api/prompts', post(text))).body.prompt.id);
    }
    db.prepare('UPDATE prompts SET last_activity_at = id WHERE user_id = ?').run(ben.id);
    const own = (await asha.call('POST', '/api/prompts', post('Does anyone else name their bread?', true))).body.prompt.id;
    const suggested = async (): Promise<number[]> => (await asha.call('GET', '/api/wall/suggested')).body.prompts.map(({ id }: { id: number }) => id);
    const [bread, bridge, whistle, meal] = ids;

    giveMap(db, asha.id, ['I name my sourdough starters'], false);
    assert.deepEqual(await suggested(), [meal, whistle, bridge, bread]);
    assert.deepEqual(model.sent, [], 'not read without having turned it on');

    db.prepare('UPDATE love_maps SET reading = 1').run();
    model.state.down = true;
    assert.deepEqual(await suggested(), [meal, whistle, bridge, bread]);
    model.state.down = false;
    assert.deepEqual(await suggested(), [meal, bread, whistle, bridge]);
    assert.ok(!model.sent.join('\n').includes('name their bread'), `their own anonymous question (${own}) is not sent with their map`);

    const before = model.sent.length;
    await suggested();
    assert.equal(model.sent.length, before, 'asked once');
    await asha.call('POST', `/api/prompts/${meal}/answers`, post('It is the only meal'));
    assert.deepEqual(await suggested(), [bread, whistle, bridge]);
  });
});

test('a finished table is scored by meaning; drafts and unfinished tables are never read', async () => {
  const model = standIn(() => 3.1);
  await withServer(model.decide, ['table-score'], async ({ member }) => {
    const [asha, ben] = [await member('Asha'), await member('Ben')];
    await asha.call('POST', '/api/tables/join');
    const { table } = (await ben.call('POST', '/api/tables/join')).body;
    const answer = (text: string) => ({ body: text, composeMs: 9_000, keystrokes: text.length, spokenMs: 0, spokenChars: 0 });
    await ben.call('POST', `/api/tables/${table.id}/draft`, { text: 'SECRET draft that is long enough to count' });
    await asha.call('POST', `/api/tables/${table.id}/answer`, answer('The smell of rain on a hot road'));
    assert.deepEqual(model.sent, []);
    const done = (await ben.call('POST', `/api/tables/${table.id}/answer`, answer('When the first storm of summer arrives'))).body.table;
    assert.equal(done.meter, 80);
    assert.equal((await asha.call('GET', '/api/tables/current')).body.table.meter, 80);
    assert.ok(!model.sent.join('\n').includes('SECRET'));
  });
});

test('when the model is down, a finished table keeps the word meter', async () => {
  const model = standIn(() => 4);
  model.state.down = true;
  await withServer(model.decide, ['table-score'], async ({ db, member }) => {
    const [asha, ben] = [await member('Asha'), await member('Ben')];
    await asha.call('POST', '/api/tables/join');
    const { table } = (await ben.call('POST', '/api/tables/join')).body;
    const body = { body: 'alpha, bravo, charlie, delta', composeMs: 9_000, keystrokes: 28, spokenMs: 0, spokenChars: 0 };
    await asha.call('POST', `/api/tables/${table.id}/answer`, body);
    assert.equal((await ben.call('POST', `/api/tables/${table.id}/answer`, body)).body.table.meter, 100);
    assert.equal(db.prepare('SELECT meter FROM tables').get()!.meter, null);
  });
});

test('every feature is off by default', async () => {
  const model = standIn(() => 4);
  await withServer(model.decide, [], async ({ db, member, reviewed }) => {
    const asha = await member('Asha');
    giveMap(db, asha.id, ['I name my sourdough starters'], true);
    await asha.call('POST', '/api/prompts', post('You are all pathetic'));
    await reviewed();
    assert.equal((await asha.call('GET', '/api/wall/suggested')).status, 404);
    assert.deepEqual(model.sent, []);
  });
});
