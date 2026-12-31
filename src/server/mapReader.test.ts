/** What the map reader may see, and how a map responds (spec 009). Gemini is replaced by a stand-in. */

import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { candidateQuotes, wholeThoughts } from '../lovemap/nodeExtractor.ts';
import { GROW_EVERY_MS } from '../lovemap/questions.ts';
import { createRootInvites } from './accounts.ts';
import { createApp } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import { learnFromWall } from './loveMap.ts';
import { READING_VERSION } from '../legal.ts';
import { ReaderBusyError, type Decide } from './decide.ts';
import { createMapQueue, createMapReader } from './mapReader.ts';

const BASE = 1_800_000_000_000;
const typed = (text: string) => ({ text, composeMs: 9_000, keystrokes: text.length, spokenMs: 0, spokenChars: 0 });
const ANSWERS = [
  { question: 'hill', ...typed('Um so I guess ambition and rest are not opposites, that is kind of it.') },
  { question: 'sunday', ...typed('Wake up late, make pancakes with my sister. Apart from that nothing much.') },
  { question: 'obsession', ...typed('I name my sourdough starters.') },
];

/** Scores what the test names, and keeps everything it was sent. */
function standIn(scores: Record<string, number>, bonds: Array<[string, string, number]> = [], next = 'trust') {
  const sent: string[] = [];
  let down = false;
  let lasting = true;
  const decide: Decide = async (input, questions) => {
    if (down) throw new Error('down');
    sent.push(input, ...Object.values(questions).map((question) => question.instructions));
    return Object.fromEntries(
      Object.entries(questions).map(([key, question]) => {
        const text = question.instructions;
        if (question.type === 'choice') return [key, { choice: key === 'kind' ? 'Rituals' : next }];
        if (key === 'lasting') return [key, { score: lasting ? 1.9 : 0.2 }];
        const pair = bonds.find(([a, b]) => text.includes(`"${a}"`) && text.includes(`"${b}"`));
        if (text.startsWith('How do these two')) return [key, { score: pair?.[2] ?? 0 }];
        return [key, { score: scores[/"(.*)"$/.exec(text)?.[1] ?? ''] ?? 0 }];
      }),
    );
  };
  return { decide, sent, fail: () => { down = true; }, smallTalk: () => { lasting = false; } };
}

async function withMember(
  decide: Decide | null,
  run: (ctx: {
    db: ReturnType<typeof createDatabase>;
    set: (at: number) => void;
    idle: () => Promise<void>;
    call: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
  }) => Promise<void>,
): Promise<void> {
  let time = BASE;
  const db = createDatabase(':memory:');
  const many = { max: 100_000 };
  const app = createApp({
    db, now: () => time, passkeys: fakePasskeys(), decisions: { learning: decide },
    rateLimit: many, ipRateLimit: many, authRateLimit: many,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const { cookie } = await joinWithInvite(url, createRootInvites(db, 1, time)[0], 'Asha');
    await run({
      db,
      set: (at) => { time = at; },
      idle: () => app.locals.mapIdle(),
      call: async (method, path, body) => {
        const response = await fetch(url + path, {
          method,
          headers: { cookie: cookie as string, 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: response.status, body: await response.json() };
      },
    });
  } finally {
    await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    db.close();
  }
}

const PICKS = { 'ambition and rest are not opposites': 2, 'make pancakes with my sister': 1.9, 'I name my sourdough starters': 2.5 };
const quotes = (map: any): string[] => map.nodes.map((node: any) => node.quote);

test('only runs of someone’s own words can be chosen, and never contact details', () => {
  const text = 'I fix things badly, and I am proud of it. Write to me at asha@example.com or 5551234567.';
  const list = candidateQuotes(text);
  assert.ok(list.length > 3);
  for (const { quote } of list) {
    assert.ok(text.includes(quote.replace(/’/g, "'")), quote);
    assert.doesNotMatch(quote, /@|\d/);
  }
  assert.ok(candidateQuotes('I love long walks at night with my dog and '.repeat(200)).length <= 400);
});

test('the reader is off until a member turns it on', async () => {
  const gemini = standIn(PICKS);
  await withMember(gemini.decide, async ({ call, idle, db }) => {
    assert.equal((await call('GET', '/api/love-map')).body.canRead, true);
    const { map } = (await call('POST', '/api/love-map', { answers: ANSWERS })).body;
    assert.equal(map.reading, false);
    for (const body of [{ on: true }, { readingVersion: '2026-12-30' }]) {
      assert.equal((await call('POST', '/api/love-map/reading', body)).status, 409, 'a yes to another wording does not count');
    }
    const prompt = (await call('POST', '/api/prompts', { ...typed('What do you do on Sundays?'), anonymous: false })).body.prompt;
    await call('POST', `/api/prompts/${prompt.id}/answers`, { ...typed('I name my sourdough starters'), anonymous: false });
    await idle();
    assert.deepEqual(gemini.sent, []);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM love_nodes').get()!.n, map.nodes.length);
  });
  await withMember(null, async ({ call }) => {
    assert.equal((await call('GET', '/api/love-map')).body.canRead, false);
    assert.equal((await call('GET', '/api/legal')).body.mapReading, false);
    assert.equal((await call('POST', '/api/love-map', { answers: ANSWERS, readingVersion: READING_VERSION })).body.map.reading, false);
  });
});

for (const { action, saveFirst, deletePath } of [
  { action: 'opting out before a map exists', saveFirst: false, deletePath: '/api/love-map/reading' },
  { action: 'saving without AI in another tab', saveFirst: false, deletePath: null },
  { action: 'saving and opting out in another tab', saveFirst: true, deletePath: '/api/love-map/reading' },
  { action: 'deleting the map', saveFirst: true, deletePath: '/api/love-map' },
]) {
  test(`a slow first opt-in cannot undo ${action}`, async () => {
    const gemini = standIn(PICKS);
    const gate = new EventEmitter();
    const slow: Decide = async (...args) => {
      if (gemini.sent.length) return gemini.decide(...args);
      const reply = gemini.decide(...args);
      gate.emit('reading');
      await once(gate, 'resume');
      return reply;
    };
    await withMember(slow, async ({ call, idle }) => {
      const body = { answers: ANSWERS, readingVersion: READING_VERSION };
      const reading = once(gate, 'reading');
      const pending = call('POST', '/api/love-map', body);
      await Promise.race([reading, pending.then(() => assert.fail('expected the first save to wait for the reader'))]);
      if (saveFirst) {
        assert.equal((await call('POST', '/api/love-map', body)).body.map.reading, true);
        await idle();
      }
      const changed = deletePath
        ? await call('DELETE', deletePath)
        : await call('POST', '/api/love-map', { answers: ANSWERS });
      assert.equal(changed.status, 200);
      assert.equal(changed.body.map?.reading ?? false, false);
      const sent = gemini.sent.length;
      gate.emit('resume');
      const stale = await pending;
      await idle();
      assert.deepEqual((await call('GET', '/api/love-map')).body.map, changed.body.map);
      assert.equal(gemini.sent.length, sent, 'no more requests go to the reader');
      assert.equal(stale.status, 409);
    });
  });
}

test('a map picks the telling quotes, connects them, and chooses the next question', async () => {
  const gemini = standIn(PICKS, [['make pancakes with my sister', 'I name my sourdough starters', 1.2]]);
  await withMember(gemini.decide, async ({ call, idle, set }) => {
    const saved = (await call('POST', '/api/love-map', { answers: ANSWERS, readingVersion: READING_VERSION })).body.map;
    assert.deepEqual(quotes(saved), Object.keys(PICKS));
    await idle();
    const { map } = (await call('GET', '/api/love-map')).body;
    const [, pancakes, bread] = map.nodes;
    assert.ok(map.links.some(([a, b]: number[]) => a === pancakes.id && b === bread.id));
    assert.equal(map.growth.questions[0], 'trust');

    // Said again: brighter, not twice.
    set(BASE + GROW_EVERY_MS);
    const reply = await call('POST', '/api/love-map/grow', { question: 'trust', ...typed('I name my sourdough starters.') });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.returned, [bread.id]);
    assert.equal(reply.body.map.nodes.length, 3);
    assert.notEqual(reply.body.map.growth.questions[0], 'trust', 'answered questions go to the back');
  });
});

test('when the reader is down, the word list makes and grows the map', async () => {
  const gemini = standIn(PICKS);
  gemini.fail();
  await withMember(gemini.decide, async ({ call, set, idle }) => {
    const saved = await call('POST', '/api/love-map', { answers: ANSWERS, readingVersion: READING_VERSION });
    assert.equal(saved.status, 200);
    assert.ok(saved.body.map.nodes.length >= 3);
    await idle();
    set(BASE + GROW_EVERY_MS);
    assert.equal((await call('POST', '/api/love-map/grow', { question: 'kept', ...typed('I kept my old film cameras') })).status, 200);
  });
});

test('a named wall answer joins the map, and leaves with the answer', async () => {
  const quote = 'I call my grandmother every Sunday';
  const gemini = standIn({ ...PICKS, [quote]: 2.4 }, [['make pancakes with my sister', quote, 1.3]]);
  await withMember(gemini.decide, async ({ call, idle }) => {
    const first = (await call('POST', '/api/love-map', { answers: ANSWERS, readingVersion: READING_VERSION })).body.map;
    const prompt = (await call('POST', '/api/prompts', { ...typed('What is the secret prompt text?'), anonymous: true })).body.prompt;
    const { answer } = (await call('POST', `/api/prompts/${prompt.id}/answers`, { ...typed(quote), anonymous: false })).body;
    await idle();
    const { map } = (await call('GET', '/api/love-map')).body;
    const added = map.nodes.at(-1);
    assert.equal(added.quote, quote);
    assert.equal(added.fromWall, 'answer');
    assert.equal(added.category, 'Rituals');
    assert.ok(map.links.some(([a, b]: number[]) => a === first.nodes[1].id && b === added.id));
    assert.ok(!gemini.sent.join('\n').includes('secret prompt text'), 'other people’s questions are not sent');

    assert.equal((await call('DELETE', `/api/answers/${answer.id}`)).status, 200);
    assert.deepEqual(quotes((await call('GET', '/api/love-map')).body.map), quotes(first));

    await call('DELETE', '/api/love-map/reading');
    const before = gemini.sent.length;
    await call('POST', `/api/prompts/${prompt.id}/answers`, { ...typed(quote), anonymous: false });
    await idle();
    assert.equal(gemini.sent.length, before, 'turned off');
  });
});

test('chats, table answers and anonymous posts are never read', async () => {
  const gemini = standIn(PICKS);
  await withMember(gemini.decide, async ({ db, call, idle }) => {
    await call('POST', '/api/love-map', { answers: ANSWERS, readingVersion: READING_VERSION });
    const { id } = db.prepare('SELECT user_id AS id FROM love_maps').get() as { id: string };
    db.prepare("INSERT INTO tables (id, prompt, created_at, expires_at) VALUES ('t', 'p', 1, 2)").run();
    db.prepare("INSERT INTO table_seats (table_id, user_id, country, answer_body) VALUES ('t', ?, 'IN', 'SECRET table answer')").run(id);
    db.prepare("INSERT INTO rooms (id, table_id, opened_at, expires_at) VALUES ('r', 't', 1, 2)").run();
    const message = db.prepare("INSERT INTO room_messages (room_id, user_id, body, created_at) VALUES ('r', ?, 'SECRET chat message', 1)").run(id);
    const prompt = (await call('POST', '/api/prompts', { ...typed('What do you hide?'), anonymous: false })).body.prompt;
    const { answer } = (await call('POST', `/api/prompts/${prompt.id}/answers`, { ...typed('SECRET anonymous answer here'), anonymous: true })).body;
    await idle();
    // Even when asked for by number.
    for (const wrong of [Number(message.lastInsertRowid), answer.id]) {
      for (const kind of ['answer', 'prompt'] as const) {
        if (kind === 'prompt' && wrong === prompt.id) continue;
        await learnFromWall(db, createMapReader(gemini.decide), kind, wrong, () => BASE);
      }
    }
    assert.ok(gemini.sent.length > 0);
    assert.ok(!gemini.sent.join('\n').includes('SECRET'));
  });
});

test('a thought is offered whole, with the thing it is about', () => {
  const offered = (text: string) => wholeThoughts(text).map(({ quote }) => quote);
  const lighthouses = 'Lighthouses, I have been to thirty one of them and I keep a notebook with the sound each one makes';
  assert.ok(offered(lighthouses).includes(lighthouses));
  assert.ok(offered(lighthouses).includes('Lighthouses, I have been to thirty one of them'));
  assert.ok(offered('Typewriters. I own nine of them.').includes('Typewriters. I own nine of them'));
  assert.ok(offered('Why do I cry at airports?').includes('Why do I cry at airports?'));
  assert.ok(!offered('I love my hives on the roof. The shop was closed today.').some((quote) => quote.includes('roof. The')));
  for (const secret of ['I love bees, write to asha@example.com, I answer', 'I love bees, call 98765 43210, I answer', 'I love bees, see www.bees.com, I answer']) {
    for (const quote of offered(secret)) assert.doesNotMatch(quote, /@|\d|www|\.com/);
  }
});

test('an answer that names the thing first keeps the thing', () => {
  const offered = (text: string) => wholeThoughts(text, 14).map(({ quote }) => quote);
  const keyboards = offered('Right now it is mechanical keyboards. I have built four of them and my wife thinks I am insane.');
  assert.ok(keyboards.includes('mechanical keyboards. I have built four of them'), keyboards.join(' / '));
  assert.ok(!keyboards.includes('mechanical keyboards'), 'the name alone is cut off');
  assert.ok(!offered('I live on bread and my grandmother’s jam.').includes('I live on bread'), 'nothing is cut off');
  assert.ok(offered('It’s old maps. I cannot throw one away.').includes('old maps. I cannot throw one away'));
  assert.ok(!offered('It is what it is and I have stopped fighting. I sleep well.').some((quote) => quote.includes('fighting. I')));
});

test('a wall question can join the map, small talk cannot, and the word rules take over when the reader is down', async () => {
  const quote = 'Why do I always cry at airports?';
  const gemini = standIn({ ...PICKS, [quote]: 2.2, 'I had soup for lunch today': 2.2 });
  await withMember(gemini.decide, async ({ call, idle }) => {
    const first = (await call('POST', '/api/love-map', { answers: ANSWERS, readingVersion: READING_VERSION })).body.map;
    const { prompt } = (await call('POST', '/api/prompts', { ...typed(quote), anonymous: false })).body;
    await idle();
    const added = (await call('GET', '/api/love-map')).body.map.nodes.at(-1);
    assert.deepEqual([added.quote, added.fromWall, added.category], [quote, 'prompt', 'Rituals']);
    assert.equal((await call('DELETE', `/api/prompts/${prompt.id}`)).status, 200);
    assert.deepEqual(quotes((await call('GET', '/api/love-map')).body.map), quotes(first));

    gemini.smallTalk();
    await call('POST', '/api/prompts', { ...typed('I had soup for lunch today'), anonymous: false });
    await idle();
    assert.deepEqual(quotes((await call('GET', '/api/love-map')).body.map), quotes(first));

    gemini.fail();
    await call('POST', '/api/prompts', { ...typed('Does anyone else name their houseplants?'), anonymous: false });
    await idle();
    assert.equal((await call('GET', '/api/love-map')).body.map.nodes.length, first.nodes.length + 1);
  });
});

test('a busy reader is asked again, a broken one is skipped, and neither stops the queue', async () => {
  const queue = createMapQueue(1);
  const done: string[] = [];
  let tries = 0;
  queue.add(async () => { throw new Error('broken'); });
  queue.add(async () => { tries += 1; if (tries < 3) throw new ReaderBusyError('busy'); done.push('busy'); });
  queue.add(async () => { done.push('last'); });
  // The retry timer never keeps a server from stopping, so something else has to keep this test running.
  const awake = setInterval(() => {}, 1_000);
  await queue.idle();
  clearInterval(awake);
  assert.deepEqual(done, ['busy', 'last']);
});
