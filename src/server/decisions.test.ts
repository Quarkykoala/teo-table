/** The decision features through the real HTTP routes (spec 010). The model is a stand-in; nothing leaves this machine. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createRootInvites } from './accounts.ts';
import { deleteAccount, exportAccount } from './accountData.ts';
import { createApp } from './app.ts';
import { createDatabase } from './db.ts';
import type { Decide, Decisions } from './decide.ts';
import { prepareDrop, runDueDrops } from './drop.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import { READING_VERSION } from '../legal.ts';
import { startReading } from './loveMap.ts';
import { SEED_AUTHOR_ID } from './seed.ts';
import { clearFlag, listFlagged } from './wallReview.ts';

type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
interface Ctx {
  db: DatabaseSync;
  reviewed: () => Promise<void>;
  idle: () => Promise<void>;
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

async function withServer(decide: Decide, features: Array<keyof Decisions>, run: (ctx: Ctx) => Promise<void>): Promise<void> {
  const db = createDatabase(':memory:');
  const many = { max: 100_000 };
  const app = createApp({
    db, passkeys: fakePasskeys(), decisions: Object.fromEntries(features.map((name) => [name, decide])),
    rateLimit: many, ipRateLimit: many, reportRateLimit: many, authRateLimit: many,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run({
      db,
      reviewed: () => app.locals.reviewIdle(),
      idle: () => app.locals.mapIdle(),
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

/** Gives a member a map without asking anyone anything. Everyone once said yes to the older, narrower wording. */
function giveMap(db: DatabaseSync, userId: string, quotes: string[], reading: boolean): void {
  db.prepare('INSERT INTO love_maps (user_id, created_at, updated_at, reading) VALUES (?, 1, 1, 1)').run(userId);
  if (reading) startReading(db, userId, 1);
  const insert = db.prepare("INSERT INTO love_nodes (user_id, concept, label, category, quote) VALUES (?, ?, ?, 'Quirks', ?)");
  for (const quote of quotes) insert.run(userId, quote, quote, quote);
}

test('an overlap link finds a shared meaning only between two members who said yes', async () => {
  const model = standIn((text) => Number(text.includes('dog person') && text.includes('labrador')) * 1.8);
  await withServer(model.decide, ['learning'], async ({ db, member }) => {
    const [asha, ben] = [await member('Asha'), await member('Ben')];
    giveMap(db, asha.id, ['definitely a dog person', 'I fold maps wrong', 'I whistle in lifts'], true);
    giveMap(db, ben.id, ['I miss my labrador', 'my umbrella has a name', 'corks in every drawer'], false);
    const token = (await asha.call('POST', '/api/love-map/link', { on: true })).body.map.shareToken;
    const shared = async () => (await ben.call('POST', `/api/overlap/${token}`, { useMyMap: true })).body.shared;
    assert.deepEqual(await shared(), []);
    assert.deepEqual(model.sent, []);
    startReading(db, ben.id, 1);
    model.state.down = true;
    assert.deepEqual(await shared(), [], 'the words decide while the model is down');
    model.state.down = false;
    assert.deepEqual(await shared(), [{ mine: 'I miss my labrador', theirs: 'definitely a dog person', category: 'Quirks' }]);
  });
});

test('a harmful post is noted for a person, and nothing else happens to it or its writer', async () => {
  const model = standIn((text, input) => (input.includes('pathetic') && text.includes('insult') ? 1.9 : 0.1));
  await withServer(model.decide, ['wallReview'], async ({ db, member, reviewed }) => {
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

test('suggested questions fit the map, come only from writers who said yes and the site itself, and stop with a no', async () => {
  const model = standIn((text) => (text.includes('bread') ? 2.8 : 0.5));
  await withServer(model.decide, ['learning'], async ({ db, member, idle }) => {
    const [asha, ben, cleo] = [await member('Asha'), await member('Ben'), await member('Cleo')];
    const ask = async (who: typeof asha, text: string, anonymous = false): Promise<number> =>
      (await who.call('POST', '/api/prompts', post(text, anonymous))).body.prompt.id;
    giveMap(db, asha.id, ['I name my sourdough starters'], false);
    giveMap(db, ben.id, ['corks in every drawer'], true);
    giveMap(db, cleo.id, ['I fold maps wrong'], false);
    const bread = await ask(ben, 'Who bakes their own bread?');
    const bridge = await ask(ben, 'What is your favourite bridge?');
    const anonymous = await ask(ben, 'SECRET bread, asked anonymously?', true);
    const unasked = await ask(cleo, 'SECRET bread, by someone who never said yes?');
    await ask(asha, 'Does anyone else name their bread?');
    await idle();
    const me = async () => (await asha.call('GET', '/api/me')).body;
    const suggested = async (): Promise<number[]> => (await asha.call('GET', '/api/wall/suggested')).body.prompts.map(({ id }: { id: number }) => id);

    model.sent.length = 0;
    assert.equal((await asha.call('GET', '/api/wall/suggested')).status, 404);
    assert.equal((await me()).suggestions, undefined);
    assert.deepEqual(model.sent, [], 'not read without a yes');

    assert.equal((await asha.call('POST', '/api/love-map/reading', { readingVersion: READING_VERSION })).status, 200);
    assert.equal((await me()).suggestions, true);
    model.state.down = true;
    assert.deepEqual(await suggested(), []);
    model.state.down = false;
    assert.deepEqual(await suggested(), [bread], 'only what fits');
    const sent = model.sent.join('\n');
    assert.ok(sent.includes('favourite bridge') && sent.includes('sourdough'));
    for (const never of ['SECRET', 'Ben', 'Asha']) assert.ok(!sent.includes(never), never);

    const before = model.sent.length;
    await suggested();
    assert.equal(model.sent.length, before, 'asked once');

    // The writer says no: their questions are neither sent nor suggested from then on.
    await ben.call('DELETE', '/api/love-map/reading');
    model.sent.length = 0;
    assert.deepEqual(await suggested(), []);
    assert.ok(!model.sent.join('\n').includes('bridge'));
    const wall = (await asha.call('GET', '/api/wall?sort=newest')).body.prompts.map(({ id }: { id: number }) => id);
    for (const id of [bread, bridge, anonymous, unasked]) assert.ok(wall.includes(id), 'the wall itself never changes');

    db.prepare('INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?, ?, 1)').run(SEED_AUTHOR_ID, 'TwoTable');
    const own = Number(db.prepare("INSERT INTO prompts (user_id, text, anonymous, compose_ms, keystrokes, created_at, last_activity_at) VALUES (?, 'Is bread a meal?', 0, 0, 1, 1, 1)").run(SEED_AUTHOR_ID).lastInsertRowid);
    assert.deepEqual(await suggested(), [own], 'the site’s own questions may be used');
  });
});

test('no words of someone who has not said yes are ever sent, whatever they and others do', async () => {
  const model = standIn((text) => (text.includes('SECRET') ? 2 : 1.8));
  await withServer(model.decide, ['learning'], async ({ db, member, idle, reviewed }) => {
    const [asha, ben] = [await member('Asha'), await member('Ben')];
    const answers = (mark: string) => [
      { question: 'hill', ...typed(`${mark} toast is better cold than hot.`) },
      { question: 'sunday', ...typed(`I swim in ${mark} lakes before breakfast.`) },
      { question: 'obsession', ...typed(`I collect ${mark} corks from good evenings.`) },
    ];
    assert.equal((await asha.call('POST', '/api/love-map', { answers: answers('open'), readingVersion: READING_VERSION })).body.map.reading, true);
    assert.equal((await ben.call('POST', '/api/love-map', { answers: answers('SECRET'), readingVersion: '2026-12-30' })).body.map.reading, false);
    // Ben asks, answers and grows; both use each other's links; both take seats, sit at a table and draft.
    const hers = (await asha.call('POST', '/api/prompts', post('What do you collect from good evenings?'))).body.prompt.id;
    const his = (await ben.call('POST', '/api/prompts', post('Who else keeps SECRET corks?'))).body.prompt.id;
    await ben.call('POST', `/api/prompts/${hers}/answers`, post('I keep SECRET corks in every drawer'));
    await asha.call('POST', `/api/prompts/${his}/answers`, post('I keep mine in a blue bowl by the door'));
    await asha.call('POST', `/api/prompts/${his}/answers`, post('SECRET anonymous thing about me', true));
    await idle();
    db.prepare('UPDATE love_maps SET updated_at = 1').run();
    assert.equal((await ben.call('POST', '/api/love-map/grow', { question: 'kept', ...typed('I kept every SECRET ticket from the ferry.') })).status, 200);
    for (const [owner, visitor] of [[asha, ben], [ben, asha]]) {
      const token = (await owner.call('POST', '/api/love-map/link', { on: true })).body.map.shareToken;
      assert.equal((await visitor.call('POST', `/api/overlap/${token}`, { useMyMap: true })).status, 200);
      assert.equal((await visitor.call('POST', `/api/overlap/${token}`, { answers: answers('SECRET visitor') })).status, 200);
    }
    for (const who of [asha, ben]) assert.equal((await who.call('POST', '/api/drop/seat')).status, 200);
    const seat = db.prepare('SELECT drop_at AS at FROM drop_seats').get() as { at: number };
    assert.equal(await prepareDrop(db, model.decide, seat.at - 1), 0);
    assert.equal(runDueDrops(db, seat.at, true).tables, 1, 'they are still matched, on words');
    const drop = db.prepare("SELECT id FROM tables WHERE kind = 'drop'").get() as { id: string };
    await asha.call('POST', `/api/drop/tables/${drop.id}/question`, typed('What is a SECRET drop question worth?'));
    await asha.call('POST', '/api/tables/join');
    const { table } = (await ben.call('POST', '/api/tables/join')).body;
    for (const who of [asha, ben]) {
      await who.call('POST', `/api/tables/${table.id}/draft`, { text: 'SECRET draft that is long enough' });
      const done = await who.call('POST', `/api/tables/${table.id}/answer`, { ...typed('My SECRET table answer goes here'), body: 'My SECRET table answer goes here' });
      assert.equal(done.status, 200, JSON.stringify(done.body));
    }
    for (const who of [asha, ben]) await who.call('GET', '/api/wall/suggested');
    await idle();
    await reviewed();
    const sent = model.sent.join('\n');
    assert.ok(sent.includes('blue bowl') && sent.includes('open lakes'), 'the one who said yes is read');
    for (const never of ['SECRET', 'Asha', 'Ben', asha.id, ben.id]) assert.ok(!sent.includes(never), never);
  });
});

test('a no counts at once, also for work that is waiting or half done, and deletes what was worked out', async () => {
  const model = standIn(() => 1.8);
  let release = () => {};
  let held: Promise<void> | null = null;
  const slow: Decide = async (input, questions, timeoutMs) => {
    const reply = await model.decide(input, questions, timeoutMs);
    if (held) await held;
    return reply;
  };
  await withServer(slow, ['learning'], async ({ db, member, idle }) => {
    const [asha, ben] = [await member('Asha'), await member('Ben')];
    giveMap(db, asha.id, ['definitely a dog person', 'I fold maps wrong', 'I whistle in lifts'], true);
    giveMap(db, ben.id, ['I miss my labrador', 'my umbrella has a name', 'corks in every drawer'], true);
    const token = (await asha.call('POST', '/api/love-map/link', { on: true })).body.map.shareToken;
    await ben.call('POST', `/api/overlap/${token}`, { useMyMap: true });
    const [first, second] = db.prepare('SELECT id FROM love_nodes WHERE user_id = ? ORDER BY id').all(ben.id) as Array<{ id: number }>;
    db.prepare('INSERT INTO love_links VALUES (?, ?)').run(first.id, second.id);
    db.prepare("UPDATE love_maps SET next_question = 'trust' WHERE user_id = ?").run(ben.id);
    const count = (sql: string): number => Number(Object.values(db.prepare(sql).get()!)[0]);
    assert.ok(count('SELECT COUNT(*) FROM love_bonds') > 0);

    held = new Promise((resolve) => { release = resolve; });
    model.sent.length = 0;
    await ben.call('POST', '/api/prompts', post('Why do I always cry at airports?'));
    await ben.call('POST', '/api/prompts', post('Who else irons in the dark?'));
    while (model.sent.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    const already = model.sent.length;
    const { map } = (await ben.call('DELETE', '/api/love-map/reading')).body;
    assert.deepEqual([map.reading, map.nodes.length], [false, 3]);
    release();
    held = null;
    await idle();
    assert.equal(model.sent.length, already, 'nothing more is sent, not even the rest of what had begun');
    assert.ok(!model.sent.join('\n').includes('irons in the dark'));

    assert.equal(count('SELECT COUNT(*) FROM love_bonds'), 0);
    assert.equal(count('SELECT COUNT(*) FROM love_links'), 0);
    assert.equal(count(`SELECT COUNT(*) FROM love_nodes WHERE user_id = '${ben.id}' AND subjects IS NOT NULL`), 0);
    assert.equal(count(`SELECT COUNT(*) FROM love_maps WHERE user_id = '${ben.id}' AND (next_question IS NOT NULL OR reading_version IS NOT NULL)`), 0);
    const quotes = (await ben.call('GET', '/api/love-map')).body.map.nodes.map((node: { quote: string }) => node.quote);
    assert.ok(quotes.includes('I miss my labrador') && quotes.some((quote: string) => quote.includes('airports')), 'the word rules take over');

    // Deleting the map or the account does the same.
    startReading(db, ben.id, 1);
    await ben.call('POST', `/api/overlap/${token}`, { useMyMap: true });
    assert.ok(count('SELECT COUNT(*) FROM love_bonds') > 0);
    assert.equal((exportAccount(db, ben.id, 2)!.identityMap as Record<string, unknown>).letsAiReadWhatYouWrite, true);
    await ben.call('DELETE', '/api/love-map');
    assert.equal(count('SELECT COUNT(*) FROM love_bonds'), 0);
    held = new Promise((resolve) => { release = resolve; });
    model.sent.length = 0;
    const saving = asha.call('POST', '/api/prompts', post('Why do I whistle at trains?'));
    await saving;
    while (model.sent.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    const last = model.sent.length;
    deleteAccount(db, asha.id, 3);
    release();
    held = null;
    await idle();
    assert.equal(model.sent.length, last);
    assert.equal(count('SELECT COUNT(*) FROM love_nodes'), 0);
  });
});

test('a finished table is scored by meaning; drafts and unfinished tables are never read', async () => {
  const model = standIn(() => 3.1);
  await withServer(model.decide, ['tableScore'], async ({ member }) => {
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
  await withServer(model.decide, ['tableScore'], async ({ db, member }) => {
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
