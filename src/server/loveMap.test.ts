/** The Identity Map and the nightly drop (spec 009), through the real HTTP routes. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { LoveMapView } from '../types.ts';
import { createRootInvites } from './accounts.ts';
import { createApp } from './app.ts';
import { createDatabase } from './db.ts';
import { DROP_GRACE_MS, DROP_TABLE_TTL_MS, runDueDrops } from './drop.ts';
import { nextDropAt, parseDropSchedule } from './dropSchedule.ts';
import { extractNodes } from '../lovemap/nodeExtractor.ts';
import { linkNodes, placeMemory } from '../lovemap/layout.ts';
import { addWallToSavedMaps, repairSavedMaps } from './loveMap.ts';
import { postNodes } from '../lovemap/nodeExtractor.ts';
import { GROW_EVERY_MS, GROW_QUESTIONS, MAX_MAP_NODES } from '../lovemap/questions.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import { runRetention } from './retention.ts';
import { ROOM_TTL_MS } from './rooms.ts';
import { addPairBlock } from './tableSafety.ts';

const BASE = 1_800_000_000_000;
const DAY = 24 * 60 * 60_000;

type Reply = { status: number; body: any };
interface Member {
  id: string;
  call: (method: string, path: string, body?: unknown) => Promise<Reply>;
}
interface Ctx {
  db: DatabaseSync;
  now: () => number;
  set: (at: number) => void;
  visitor: Member['call'];
  member: (name: string, country?: string | null) => Promise<Member>;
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
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const caller =
    (cookie: string | null): Member['call'] =>
    async (method, path, body) => {
      const headers: Record<string, string> = {};
      if (cookie) headers.cookie = cookie;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const init = { method, headers, body: body === undefined ? undefined : JSON.stringify(body) };
      const response = await fetch(`${baseUrl}${path}`, init);
      return { status: response.status, body: await response.json() };
    };
  try {
    await run({
      db,
      now: () => time,
      set: (at) => {
        time = at;
      },
      visitor: caller(null),
      member: async (name, country = 'IN') => {
        const joined = await joinWithInvite(baseUrl, createRootInvites(db, 1, time)[0], name);
        const row = db.prepare('SELECT user_id AS id FROM credentials WHERE id = ?').get(joined.credentialId) as {
          id: string;
        };
        const member = { id: row.id, call: caller(joined.cookie) };
        if (country) assert.equal((await member.call('POST', '/api/me', { country })).status, 200);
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

const typed = (text: string) => ({ text, composeMs: 9_000, keystrokes: text.length, spokenMs: 0, spokenChars: 0 });
const answers = (...texts: string[]) => ({
  answers: texts.map((text, i) => ({ question: ['hill', 'sunday', 'obsession', 'tease', 'explain'][i], ...typed(text) })),
});
const TEA = answers(
  'I think being honest matters more than being nice. I hate small talk.',
  'I love long walks at night, making chai slowly, and reading old books in bed.',
  'I am obsessed with vinyl records and fountain pens.',
);
const TEA_TOO = answers(
  'Being on time is a form of respect. I hate small talk.',
  'I love long walks at night, cooking dinner for friends, and reading old books.',
  'I am obsessed with film cameras and birdwatching.',
);

async function map(member: Member, body = TEA): Promise<any> {
  const saved = await member.call('POST', '/api/love-map', body);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body.map;
}

/** Both make a map and save a seat, and the drop runs. */
async function seatPair(ctx: Ctx, a: Member, b: Member): Promise<any> {
  await map(a);
  await map(b, TEA_TOO);
  for (const member of [a, b]) assert.equal((await member.call('POST', '/api/drop/seat')).status, 200);
  ctx.set((await a.call('GET', '/api/drop')).body.nextDropAt);
  const { table } = (await a.call('GET', '/api/drop')).body;
  assert.ok(table, 'seated at the drop');
  return table;
}

const ask = (member: Member, id: string, text = 'What makes that yours?') =>
  member.call('POST', `/api/drop/tables/${id}/question`, typed(text));

test('the drop time follows its time zone, daylight saving included', () => {
  const india = parseDropSchedule({});
  assert.equal(new Date(nextDropAt(Date.UTC(2027, 0, 5, 15, 29), india)).toISOString(), '2027-01-05T15:30:00.000Z');
  assert.equal(new Date(nextDropAt(Date.UTC(2027, 0, 5, 15, 30), india)).toISOString(), '2027-01-06T15:30:00.000Z');
  const newYork = parseDropSchedule({ DROP_TIME: '19:00', DROP_TIME_ZONE: 'America/New_York' });
  // Clocks go forward on 14 March 2027.
  assert.equal(new Date(nextDropAt(Date.UTC(2027, 2, 13, 12), newYork)).toISOString(), '2027-03-14T00:00:00.000Z');
  assert.equal(new Date(nextDropAt(Date.UTC(2027, 2, 14, 12), newYork)).toISOString(), '2027-03-14T23:00:00.000Z');
  assert.throws(() => parseDropSchedule({ DROP_TIME: '25:00' }));
  assert.throws(() => parseDropSchedule({ DROP_TIME_ZONE: 'Mars/Olympus' }));
});

test('a map holds only the member’s own words, and keeps the hidden concept off the wire', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    assert.equal((await a.call('GET', '/api/love-map')).body.map, null);
    const saved = await map(a);
    const spoken = TEA.answers.map((entry) => entry.text.toLowerCase()).join(' ');
    assert.ok(saved.nodes.length >= 3);
    for (const node of saved.nodes) {
      assert.ok(spoken.includes(node.quote.toLowerCase()), node.quote);
      assert.deepEqual(Object.keys(node).sort(), ['addedAt', 'category', 'fromWall', 'id', 'mentions', 'others', 'quote', 'rarity', 'said']);
    }
    assert.equal((await a.call('DELETE', `/api/love-map/nodes/${saved.nodes[0].id}`)).body.map.nodes.length, saved.nodes.length - 1);
    const b = await ctx.member('Ben');
    assert.equal((await b.call('DELETE', `/api/love-map/nodes/${saved.nodes[1].id}`)).status, 404);
  });
});

test('rarity on save and reload counts real maps, never the matching weights or inactive accounts', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const c = await ctx.member('Chen');
    const read = async (): Promise<LoveMapView> => (await a.call('GET', '/api/love-map')).body.map;
    const books = (saved: LoveMapView) => saved.nodes.find((item) => item.quote.includes('old books'))!;
    const first: LoveMapView = await map(a);
    assert.equal(first.mapCount, 1, 'members without a map do not count');
    assert.ok(first.nodes.every((node) => node.others === 0));
    assert.ok(books(first).rarity < 0.3, 'reading still gets its broad-topic penalty for matching');
    const second: LoveMapView = await map(b, TEA_TOO);
    assert.equal(second.mapCount, 2);
    assert.equal(books(second).others, 1);
    assert.equal(second.nodes.find((node) => node.quote.includes('film cameras'))?.others, 0);
    await map(c, TEA_TOO);
    const refreshed = await read();
    assert.equal(refreshed.mapCount, 3);
    assert.equal(books(refreshed).others, 2);
    assert.equal(JSON.stringify(refreshed).includes('film cameras'), false);
    ctx.db.prepare('UPDATE users SET banned_at = ? WHERE id = ?').run(BASE, b.id);
    ctx.db.prepare('UPDATE users SET deleted_at = ? WHERE id = ?').run(BASE, c.id);
    const alone = await read();
    assert.equal(alone.mapCount, 1);
    assert.ok(alone.nodes.every((node) => node.others === 0));
  });
});

test('a map grows by one answer a day, keeps what was there, and notices what comes up again', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const grow = (question: string, text: string) => a.call('POST', '/api/love-map/grow', { question, ...typed(text) });
    assert.equal((await grow('kept', 'I kept my old film cameras')).status, 404);
    const first = await map(a);
    assert.equal(first.growth.opensAt, BASE + GROW_EVERY_MS);
    assert.equal((await grow('kept', 'I kept my old film cameras')).status, 409, 'not open yet');

    ctx.set(BASE + GROW_EVERY_MS);
    const open = (await a.call('GET', '/api/love-map')).body.map;
    assert.equal(open.growth.opensAt, null);
    assert.equal((await grow('kept', 'um')).status, 400);
    assert.equal((await grow('hill', 'I love film cameras')).status, 400, 'not one of the daily questions');
    const asked = open.growth.questions[0];
    const answer = 'I have kept film cameras for years. I still go on long walks at night.';
    const pasted = { question: asked, ...typed(answer), keystrokes: 1 };
    assert.equal((await a.call('POST', '/api/love-map/grow', pasted)).status, 400);
    const grown = await grow(asked, answer);
    assert.equal(grown.status, 200, JSON.stringify(grown.body));
    assert.ok(grown.body.added.length >= 1);
    assert.equal(grown.body.returned.length, 1, 'the walks were already there');
    assert.deepEqual(grown.body.map.nodes.slice(0, first.nodes.length).map((n: any) => n.id), first.nodes.map((n: any) => n.id));
    const again = grown.body.map.nodes.find((n: any) => n.id === grown.body.returned[0]);
    assert.equal(again.mentions, 2);
    assert.equal(again.addedAt, BASE);
    assert.equal(grown.body.map.nodes.at(-1).addedAt, ctx.now());
    assert.equal(grown.body.map.growth.questions.at(-1), asked, 'answered questions go to the back');
    assert.equal((await grow('awake', 'I think about film cameras')).status, 409, 'one a day');
    assert.equal((await ctx.visitor('POST', '/api/love-map/grow', { question: 'kept', ...typed(answer) })).status, 401);
  });
});

test('an unanswered map question stays put today and changes each following day, even after a skipped week', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    await map(a);
    const growth = async () => (await a.call('GET', '/api/love-map')).body.map.growth;
    ctx.set(BASE + GROW_EVERY_MS);
    const first = await growth();
    assert.equal(first.opensAt, null);
    // The test server uses the default Asia/Kolkata drop clock.
    assert.equal(new Date(first.refreshAt).toISOString().slice(11), '18:30:00.000Z');
    ctx.set(first.refreshAt - 1);
    assert.deepEqual(await growth(), first);
    const seen = new Set([first.questions[0]]);
    for (let day = 0; day < 29; day++) {
      ctx.set(first.refreshAt + day * DAY);
      seen.add((await growth()).questions[0]);
    }
    assert.equal(seen.size, 30);
    assert.equal(new Set(GROW_QUESTIONS.map((q) => q.text)).size, GROW_QUESTIONS.length);
    // A reply started yesterday still belongs to yesterday's question.
    const reply = await a.call('POST', '/api/love-map/grow', { question: first.questions[0], ...typed('My old film cameras') });
    assert.equal(reply.status, 200);
    ctx.set(ctx.now() + GROW_EVERY_MS + 7 * DAY);
    const later = await growth();
    assert.notEqual(later.questions[0], first.questions[0]);
    assert.equal(later.questions.at(-1), first.questions[0]);
  });
});

test('a full map asks for room instead of dropping anything', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const { nodes } = await map(a);
    const insert = ctx.db.prepare("INSERT INTO love_nodes (user_id, concept, label, category, quote) VALUES (?, ?, 'x', 'Values', 'x')");
    for (let i = nodes.length; i < MAX_MAP_NODES; i += 1) insert.run(a.id, `filler-${i}`);
    ctx.set(BASE + GROW_EVERY_MS);
    assert.equal((await a.call('GET', '/api/love-map')).body.map.growth.full, true);
    assert.equal((await a.call('POST', '/api/love-map/grow', { question: 'kept', ...typed('I kept my film cameras') })).status, 409);
  });
});

test('everything on a map is connected, and a big map keeps its lights apart', () => {
  const kinds = ['Rituals', 'Obsessions', 'Values', 'Quirks'] as const;
  const nodes = Array.from({ length: MAX_MAP_NODES }, (_, i) => ({
    id: String(i), quote: `thing ${i}`, category: kinds[(i * 7) % 4], theme: i % 5 === 0 ? 'night' : null,
  }));
  const reached = new Set(['0']);
  for (const [from, to] of linkNodes(nodes)) if (reached.has(from)) reached.add(to);
  assert.equal(reached.size, nodes.length);
  for (const size of [13, 30, MAX_MAP_NODES]) {
    const { placed, height } = placeMemory(nodes.slice(0, size));
    placed.forEach((a, i) => {
      assert.ok(a.x > 40 && a.x < 300 && a.y > 10 && a.y < height - 40);
      for (const b of placed.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 26, `${size}: ${a.node.id} and ${b.node.id}`);
    });
  }
});

test('a map saved with broken quotes is made whole once, from the sentences behind them', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    await map(a);
    const first = 'Responsibilities and Freedom are not mutually exclusive, you can still be responsible and be free';
    const last = 'Music and musical theory right now, apart from that I am into chess';
    const old: Array<[string, string]> = [
      ['I’d like to read', 'I would do Yoga and Tantra, and I\u2019d like to read'],
      ['Yoga and Tantra', 'I would do Yoga and Tantra, and I\u2019d like to read'],
      ['apart from that', last], ['Music and musical theory', last],
      ['Responsibilities', first], ['Freedom are not', first], ['mutually exclusive', first], ['you can still be responsible', first],
    ];
    ctx.db.prepare('DELETE FROM love_nodes').run();
    const insert = ctx.db.prepare("INSERT INTO love_nodes (user_id, concept, label, category, quote, said) VALUES (?, ?, ?, 'Values', ?, ?)");
    for (const [quote, said] of old) insert.run(a.id, quote, quote, quote, said);
    assert.equal(repairSavedMaps(ctx.db), 1);
    const quotes = async () => (await a.call('GET', '/api/love-map')).body.map.nodes.map((node: any) => node.quote);
    assert.deepEqual((await quotes()).sort(), [
      'I am into chess', 'I would do Yoga and Tantra', 'I’d like to read', 'Music and musical theory',
      'Responsibilities and Freedom are not mutually exclusive', 'you can still be responsible and be free',
    ]);
    ctx.db.prepare("UPDATE love_nodes SET quote = 'Freedom are not' WHERE quote LIKE 'Responsibilities%'").run();
    assert.equal(repairSavedMaps(ctx.db), 0, 'only once');
  });
});

test('a wall post gives whole sentences, and empty replies give nothing', () => {
  const quotes = (text: string, kind: 'answer' | 'prompt' = 'answer') => postNodes(text, kind).map((node) => node.quote);
  assert.deepEqual(quotes('Definitely a dog person, because who loves you that much. Other than your mom.'), ['Definitely a dog person']);
  assert.deepEqual(quotes('A random stranger just hugged me when I was at my lowest'), ['A random stranger just hugged me when I was at my lowest']);
  assert.deepEqual(quotes('Varan Bhaat 🙂'), ['Varan Bhaat']);
  assert.deepEqual(quotes('Are you a cat person or a dog person? And why?', 'prompt'), ['Are you a cat person or a dog person?']);
  for (const empty of ['Yes', 'Haha same here honestly.', 'Yes I agree with this so much.', 'Write to joe@example.com or 9876543210']) {
    assert.deepEqual(quotes(empty), [], empty);
  }
});

test('named questions and answers on the wall join the map, before and after it is made', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const post = async (member: Member, path: string, text: string, anonymous = false) => {
      const reply = await member.call('POST', path, { ...typed(text), anonymous });
      assert.equal(reply.status, 201, JSON.stringify(reply.body));
      return reply.body.prompt ?? reply.body.answer;
    };
    const seen = async () => (await a.call('GET', '/api/love-map')).body.map.nodes;
    const has = async (quote: string) => (await seen()).find((node: any) => node.quote === quote);

    const theirs = await post(b, '/api/prompts', 'Which lighthouse would you live in?');
    await post(a, `/api/prompts/${theirs.id}/answers`, 'Definitely a dog person, because who loves you that much.');
    await map(a);
    assert.equal((await has('Definitely a dog person')).fromWall, 'answer', 'posted before the map');
    const daily = (await a.call('GET', '/api/love-map')).body.map.growth.opensAt;

    const mine = await post(a, '/api/prompts', 'Do you believe in soulmates?');
    assert.equal((await has('Do you believe in soulmates?')).fromWall, 'prompt');
    await post(a, `/api/prompts/${theirs.id}/answers`, 'I secretly collect umbrellas', true);
    await post(a, '/api/prompts', 'Who else secretly collects umbrellas?', true);
    const all = JSON.stringify(await seen());
    assert.ok(!all.includes('umbrellas'), 'anonymous posts stay off');
    assert.ok(!all.includes('lighthouse'), 'so do other people’s questions');
    assert.equal((await a.call('GET', '/api/love-map')).body.map.growth.opensAt, daily, 'the daily question is still there');

    const dog = await has('Definitely a dog person');
    assert.equal((await a.call('DELETE', `/api/love-map/nodes/${dog.id}`)).status, 200);
    await a.call('DELETE', `/api/prompts/${mine.id}`);
    assert.equal(await has('Do you believe in soulmates?'), undefined, 'goes with the post');
    await map(a);
    assert.equal(await has('Definitely a dog person'), undefined, 'taken off for good');
  });
});

test('maps made earlier get what was already on the wall, once; rooms and tables never', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    await map(a);
    const add = ctx.db.prepare('INSERT INTO prompts (user_id, text, anonymous, created_at) VALUES (?, ?, ?, ?)');
    add.run(a.id, 'Magnets as energy and propulsion systems', 0, 5);
    add.run(a.id, 'My anonymous umbrellas', 1, 6);
    ctx.db.prepare("INSERT INTO tables (id, prompt, created_at, expires_at) VALUES ('t', 'p', 1, 2)").run();
    ctx.db.prepare("INSERT INTO table_seats (table_id, user_id, country, answer_body) VALUES ('t', ?, 'IN', 'SECRET umbrellas')").run(a.id);
    ctx.db.prepare("INSERT INTO rooms (id, table_id, opened_at, expires_at) VALUES ('r', 't', 1, 2)").run();
    ctx.db.prepare("INSERT INTO room_messages (room_id, user_id, body, created_at) VALUES ('r', ?, 'SECRET umbrellas', 1)").run(a.id);
    assert.equal(addWallToSavedMaps(ctx.db), 1);
    assert.equal(addWallToSavedMaps(ctx.db), 0, 'only once');
    const { nodes } = (await a.call('GET', '/api/love-map')).body.map;
    const magnets = nodes.find((node: any) => node.quote === 'Magnets as energy and propulsion systems');
    assert.equal(magnets.addedAt, 5);
    assert.ok(!JSON.stringify(nodes).includes('umbrellas'));
  });
});

test('quotes read as whole thoughts, not leftovers', () => {
  const quotes = (text: string): string[] => extractNodes([{ text, defaultCategory: 'Values' }]).map((node) => node.quote);
  assert.deepEqual(quotes('Responsibilities and Freedom are not mutually exclusive, you can still be responsible and be free.'), [
    'Responsibilities and Freedom are not mutually exclusive',
  ]);
  assert.deepEqual(quotes('I would do Yoga and Tantra. Apart from that nothing much.'), ['I would do Yoga and Tantra']);
  assert.ok(quotes('People should always return the shopping cart because it shows who you are.').some((quote) => quote.endsWith('always return the shopping cart')));
  assert.ok(quotes('Money is not the most important thing in life.').includes('Money is not the most important thing in life'));
});

test('pasted, thin and signed-out answers are refused', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const pasted = { answers: TEA.answers.map((entry) => ({ ...entry, keystrokes: 1 })) };
    assert.equal((await a.call('POST', '/api/love-map', pasted)).status, 400);
    assert.equal((await a.call('POST', '/api/love-map', answers('no', 'um', 'ok'))).status, 400);
    assert.equal((await a.call('POST', '/api/love-map', { answers: [] })).status, 400);
    assert.equal((await a.call('POST', '/api/love-map', { answers: [{ ...typed('I love tea'), question: 'x' }] })).status, 400);
    assert.equal((await ctx.visitor('POST', '/api/love-map', TEA)).status, 401);
    // Spoken words count when the person talked for long enough to say them.
    const spoken = { answers: TEA.answers.map((entry) => ({ ...entry, keystrokes: 0, spokenChars: entry.text.length, spokenMs: 9_000 })) };
    assert.equal((await a.call('POST', '/api/love-map', spoken)).status, 200);
  });
});

test('contact details never become part of a map', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const body = answers(
      'I love my blog at www.ashawrites.com and I hate small talk. Honesty matters to me.',
      'I love long walks at night, reading old books, and calling 98765 43210.',
      'I am obsessed with vinyl records. I love it when people write to asha@example.com or @ashawrites.',
    );
    const wire = JSON.stringify((await map(a, body)).nodes.map((node: any) => node.quote));
    for (const leak of ['ashawrites', 'example.com', '43210']) assert.ok(!wire.includes(leak), wire);
  });
});

test('dictated table answers and room messages are accepted with their speaking time', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha', 'IN');
    const b = await ctx.member('Ben', 'JP');
    await a.call('POST', '/api/tables/join');
    const { table } = (await b.call('POST', '/api/tables/join')).body;
    const body = 'I said every word of this out loud';
    const spoken = { body, composeMs: 5_000, keystrokes: 0, spokenChars: body.length, spokenMs: 4_000 };
    assert.equal((await a.call('POST', `/api/tables/${table.id}/answer`, { ...spoken, spokenMs: undefined })).status, 400);
    assert.equal((await a.call('POST', `/api/tables/${table.id}/answer`, spoken)).status, 200);
  });
});

test('a seat needs a map and a country, and can be given up', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha', null);
    assert.equal((await a.call('POST', '/api/drop/seat')).status, 409);
    await map(a);
    assert.equal((await a.call('GET', '/api/drop')).body.problem, 'country');
    assert.equal((await a.call('POST', '/api/drop/seat')).status, 409);
    await a.call('POST', '/api/me', { country: 'IN' });
    const seated = (await a.call('POST', '/api/drop/seat')).body;
    assert.equal(seated.seated, true);
    assert.equal(seated.waiting, 1);
    assert.equal((await a.call('DELETE', '/api/drop/seat')).body.seated, false);
  });
});

test('the drop pairs two people by shared words and shows neither the name nor the concept', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha', 'IN');
    const b = await ctx.member('Ben', 'JP');
    const table = await seatPair(ctx, a, b);
    assert.equal(table.partnerCountry, 'JP');
    assert.ok(table.shared.length >= 1);
    assert.ok(table.theirMystery);
    const wire = JSON.stringify(table);
    assert.ok(!wire.includes('Ben') && !wire.includes(b.id));
    for (const item of table.shared) assert.deepEqual(Object.keys(item).sort(), ['category', 'mine', 'theirs']);
    // The other side sees the same table from its own chair.
    const other = (await b.call('GET', '/api/drop')).body.table;
    assert.equal(other.id, table.id);
    assert.equal(other.myMystery, table.theirMystery);
    // Running it again seats nobody twice.
    assert.deepEqual(runDueDrops(ctx.db, ctx.now()), { tables: 0, unpaired: 0 });
    // A drop table is invisible to Table for two.
    assert.equal((await a.call('GET', '/api/tables/current')).body.status, 'none');
  });
});

test('the room opens only when both have asked, and starts with both questions', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const { id } = await seatPair(ctx, a, b);
    assert.equal((await ask(a, id, 'Write to me at asha@example.com')).status, 400);
    const waiting = (await ask(a, id, 'Who taught you that?')).body.table;
    assert.equal(waiting.roomId, null);
    assert.equal((await ask(a, id)).status, 409);
    const theirs = (await b.call('GET', '/api/drop')).body.table;
    assert.equal(theirs.myQuestion, null);
    assert.ok(!JSON.stringify(theirs).includes('Who taught you that?'));
    const opened = (await ask(b, id, 'When did it start?')).body.table;
    assert.ok(opened.roomId);
    const { room } = (await a.call('GET', '/api/rooms/current')).body;
    assert.equal(room.kind, 'drop');
    assert.deepEqual(room.messages.map((message: any) => [message.mine, message.body]), [
      [true, 'Who taught you that?'],
      [false, 'When did it start?'],
    ]);
  });
});

test('passing, reporting and silence look the same to the other person', async () => {
  for (const action of ['pass', 'report', null]) {
    await withServer(async (ctx) => {
      const a = await ctx.member('Asha');
      const b = await ctx.member('Ben');
      const { id } = await seatPair(ctx, a, b);
      if (action) assert.equal((await a.call('POST', `/api/drop/tables/${id}/${action}`)).status, 200);
      const { table } = (await ask(b, id)).body;
      assert.equal(table.roomId, null);
      assert.equal(table.expired, false);
      assert.equal((await b.call('GET', '/api/rooms/current')).body.status, 'none');
      if (action) assert.equal((await a.call('GET', '/api/drop')).body.table, null);
      ctx.set(ctx.now() + DROP_TABLE_TTL_MS);
      assert.equal((await b.call('GET', '/api/drop')).body.table.expired, true);
    });
  }
});

test('strangers cannot act on someone else’s drop table, and nobody can ask late', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const c = await ctx.member('Cleo');
    const { id } = await seatPair(ctx, a, b);
    for (const path of ['pass', 'report']) assert.equal((await c.call('POST', `/api/drop/tables/${id}/${path}`)).status, 404);
    assert.equal((await ask(c, id)).status, 404);
    ctx.set(ctx.now() + DROP_TABLE_TTL_MS);
    assert.equal((await ask(a, id)).status, 409);
  });
});

test('blocked pairs, banned members and people who have not agreed are never seated', async () => {
  const cases: Array<(ctx: Ctx, a: Member, b: Member) => void> = [
    (ctx, a, b) => addPairBlock(ctx.db, b.id, a.id, ctx.now()),
    (ctx, _a, b) => ctx.db.prepare('UPDATE users SET banned_at = ? WHERE id = ?').run(ctx.now(), b.id),
    (ctx, _a, b) => ctx.db.prepare('UPDATE users SET terms_version = NULL WHERE id = ?').run(b.id),
  ];
  for (const arrange of cases) {
    await withServer(async (ctx) => {
      const a = await ctx.member('Asha');
      const b = await ctx.member('Ben');
      await map(a);
      await map(b, TEA_TOO);
      for (const member of [a, b]) await member.call('POST', '/api/drop/seat');
      arrange(ctx, a, b);
      ctx.set((await a.call('GET', '/api/drop')).body.nextDropAt);
      const state = (await a.call('GET', '/api/drop')).body;
      assert.equal(state.table, null);
      assert.equal(state.outcome, 'unmatched');
      // They can simply sit down again for the next one.
      assert.equal((await a.call('POST', '/api/drop/seat')).body.outcome, null);
    });
  }
});

test('people meet someone new before meeting the same person again', async () => {
  await withServer(async (ctx) => {
    const [a, b, c] = [await ctx.member('Asha'), await ctx.member('Ben'), await ctx.member('Cleo')];
    await seatPair(ctx, a, b);
    await map(c, answers('I hate small talk.', 'I love cooking dinner for friends and long walks at night.', 'I am obsessed with chess.'));
    for (const member of [a, b, c]) await member.call('POST', '/api/drop/seat');
    ctx.set((await a.call('GET', '/api/drop')).body.nextDropAt);
    const tables = await Promise.all([a, b, c].map(async (m) => (await m.call('GET', '/api/drop')).body.table?.id));
    assert.notEqual(tables[0] === tables[1] && tables[0] !== undefined && (await c.call('GET', '/api/drop')).body.table === null, true);
    assert.ok((await c.call('GET', '/api/drop')).body.table, 'the newcomer is seated');
  });
});

test('a drop the server slept through is called off', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    await map(a);
    const { nextDropAt: at } = (await a.call('POST', '/api/drop/seat')).body;
    ctx.set(at + DROP_GRACE_MS);
    assert.equal((await a.call('GET', '/api/drop')).body.outcome, 'missed');
  });
});

test('an overlap link is off until asked for, stores nothing, and dies when turned off', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const saved = await map(a);
    assert.equal(saved.shareToken, null);
    const token = (await a.call('POST', '/api/love-map/link', { on: true })).body.map.shareToken;
    assert.deepEqual((await ctx.visitor('GET', `/api/overlap/${token}`)).body, { name: 'Asha', own: false, hasMap: false });
    const before = ctx.db.prepare('SELECT COUNT(*) AS n FROM love_nodes').get();
    const result = (await ctx.visitor('POST', `/api/overlap/${token}`, TEA_TOO)).body;
    assert.ok(result.shared.length >= 1);
    assert.ok(result.score > 0 && result.score <= 100);
    assert.deepEqual(Object.keys(result).sort(), ['myMystery', 'score', 'shared', 'theirMystery']);
    assert.deepEqual(ctx.db.prepare('SELECT COUNT(*) AS n FROM love_nodes').get(), before);
    const b = await ctx.member('Ben');
    await map(b, TEA_TOO);
    assert.equal((await b.call('GET', `/api/overlap/${token}`)).body.hasMap, true);
    assert.ok((await b.call('POST', `/api/overlap/${token}`, { useMyMap: true })).body.shared.length >= 1);
    await a.call('POST', '/api/love-map/link', { on: false });
    assert.equal((await ctx.visitor('GET', `/api/overlap/${token}`)).status, 404);
    assert.notEqual((await a.call('POST', '/api/love-map/link', { on: true })).body.map.shareToken, token);
  });
});

test('export includes the map, and deleting the account removes every trace of it', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const { id } = await seatPair(ctx, a, b);
    await a.call('POST', '/api/drop/seat');
    const { deleteAccount, exportAccount } = await import('./accountData.ts');
    const exported = JSON.parse(JSON.stringify(exportAccount(ctx.db, a.id, ctx.now(), {})));
    assert.ok(exported.identityMap.things.length >= 3);
    assert.equal(exported.tables[0].kind, 'nightly drop');
    deleteAccount(ctx.db, a.id, ctx.now());
    for (const table of ['love_maps', 'love_nodes', 'drop_seats']) {
      const row = ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(a.id) as { n: number };
      assert.equal(Number(row.n), 0, table);
    }
    const kept = ctx.db.prepare('SELECT overlap_json AS o FROM table_seats WHERE table_id = ?').all(id) as Array<{ o: string | null }>;
    assert.deepEqual(kept.map((row) => row.o), [null, null]);
    assert.equal((await b.call('GET', '/api/drop')).body.table, null);
  });
});

test('drop tables follow the 30-day rule, and an open room keeps people out of the next drop', async () => {
  await withServer(async (ctx) => {
    const a = await ctx.member('Asha');
    const b = await ctx.member('Ben');
    const { id } = await seatPair(ctx, a, b);
    ctx.set(ctx.now() + 60_000);
    await ask(a, id);
    await ask(b, id);
    assert.equal((await a.call('GET', '/api/drop')).body.problem, 'room');
    assert.equal((await a.call('POST', '/api/drop/seat')).status, 409);
    ctx.set(ctx.now() + ROOM_TTL_MS);
    assert.equal((await a.call('GET', '/api/drop')).body.problem, null);
    ctx.set(ctx.now() + 31 * DAY);
    runRetention(ctx.db, ctx.now());
    assert.equal(Number((ctx.db.prepare('SELECT COUNT(*) AS n FROM tables').get() as { n: number }).n), 0);
  });
});
