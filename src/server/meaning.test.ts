/** Matching by meaning (spec 010). The model is replaced by a stand-in; nothing leaves this machine. */

import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildRarityIndex, computeOverlap, pairDrop, type Meaning } from '../lovemap/matchingEngine.ts';
import { conceptFor } from '../lovemap/nodeExtractor.ts';
import type { LoveNode, Profile } from '../lovemap/types.ts';
import { TERMS_VERSION } from '../legal.ts';
import { createDatabase } from './db.ts';
import { createDecisionsFromEnv, type Decide } from './decide.ts';
import { DROP_PREPARE_MS, prepareDrop, runDueDrops } from './drop.ts';
import { saveLoveMap, startReading, stopReading } from './loveMap.ts';
import { findSubjects, learnMeanings, loadMeaning } from './meaning.ts';
import { addPairBlock } from './tableSafety.ts';

const BASE = 1_800_000_000_000;
const DOG = 'definitely a dog person';
const LABRADOR = 'I miss my labrador';

const node = (quote: string): LoveNode => ({ ...conceptFor(quote, 'Quirks'), quote });

/** Sorts by subject and scores pairs as the test says. Everything else has nothing in common. */
function standIn(subjects: Record<string, string>, bonds: Array<[string, string, number]>) {
  const asked: string[] = [];
  const decide: Decide = async (_input, questions) =>
    Object.fromEntries(
      Object.entries(questions).map(([key, question]) => {
        asked.push(question.instructions);
        const has = (quote: string) => question.instructions.includes(`"${quote}"`);
        if (question.type === 'choice') {
          const choice = Object.entries(subjects).find(([quote]) => has(quote))?.[1] ?? 'other';
          return [key, { choice, probabilities: { [choice]: 1 } }];
        }
        return [key, { score: bonds.find(([a, b]) => has(a) && has(b))?.[2] ?? 0 }];
      }),
    );
  return { decide, asked };
}

function member(db: DatabaseSync, id: string, quotes: string[], { reading = true, seatAt = 0 } = {}): void {
  db.prepare(
    `INSERT INTO users (id, display_name, created_at, country, age_confirmed_at, terms_version, terms_accepted_at)
     VALUES (?, ?, 1, 'IN', 1, ?, 1)`,
  ).run(id, id, TERMS_VERSION);
  saveLoveMap(db, id, quotes.map(node), BASE);
  if (reading) startReading(db, id, BASE);
  if (seatAt) db.prepare('INSERT INTO drop_seats (user_id, drop_at, created_at) VALUES (?, ?, ?)').run(id, seatAt, BASE);
}

const ASHA = [DOG, 'I iron shirts at midnight', 'marmalade on everything'];
const BEN = [LABRADOR, 'my umbrella has a name', 'I whistle in lifts'];
const DOGS = standIn({ [DOG]: 'animals', [LABRADOR]: 'animals' }, [[DOG, LABRADOR, 1.8]]);

test('two people who share a meaning but no word are seated together', async () => {
  const db = createDatabase(':memory:');
  const dropAt = BASE + DROP_PREPARE_MS;
  member(db, 'asha', ASHA, { seatAt: dropAt });
  member(db, 'ben', BEN, { seatAt: dropAt });
  assert.equal(await prepareDrop(db, DOGS.decide, BASE), 1, 'only the pair with a subject in common is compared');
  const before = DOGS.asked.length;
  assert.equal(await prepareDrop(db, DOGS.decide, BASE + 1), 0);
  assert.equal(DOGS.asked.length, before, 'nothing is asked twice');
  assert.deepEqual(runDueDrops(db, dropAt, true), { tables: 1, unpaired: 0 });
  const seat = db.prepare("SELECT overlap_json AS shown FROM table_seats WHERE user_id = 'asha'").get() as { shown: string };
  assert.deepEqual(JSON.parse(seat.shown).shared, [{ mine: DOG, theirs: LABRADOR, category: 'Quirks' }]);
  db.close();
});

test('without a model, or when it is down, the drop runs on words alone', async () => {
  const db = createDatabase(':memory:');
  const dropAt = BASE + DROP_PREPARE_MS;
  member(db, 'asha', ASHA, { seatAt: dropAt });
  member(db, 'ben', [...BEN, 'marmalade at midnight'], { seatAt: dropAt });
  member(db, 'cleo', ['marmalade on everything', 'I collect corks', 'I fold maps wrong'], { seatAt: dropAt });
  await assert.rejects(prepareDrop(db, async () => { throw new Error('down'); }, BASE));
  assert.deepEqual(runDueDrops(db, dropAt, true), { tables: 1, unpaired: 1 });
  const seated = db.prepare('SELECT user_id AS id FROM table_seats ORDER BY user_id').all() as Array<{ id: string }>;
  assert.deepEqual(seated.map(({ id }) => id), ['asha', 'cleo']);
  db.close();
});

test('nobody is read without having turned it on, and turning it off forgets what was found', async () => {
  const db = createDatabase(':memory:');
  member(db, 'asha', ASHA);
  member(db, 'ben', BEN, { reading: false });
  const model = standIn({ [DOG]: 'animals', [LABRADOR]: 'animals' }, [[DOG, LABRADOR, 1.8]]);
  assert.equal(await learnMeanings(db, model.decide, ['asha', 'ben']), 0);
  assert.deepEqual(model.asked, []);
  // A yes to the older, narrower wording is not a yes to this.
  db.prepare("UPDATE love_maps SET reading = 1, reading_version = '2026-12-30' WHERE user_id = 'ben'").run();
  assert.equal(await learnMeanings(db, model.decide, ['asha', 'ben']), 0);
  assert.deepEqual(model.asked, []);
  startReading(db, 'ben', BASE);
  assert.equal(await learnMeanings(db, model.decide, ['asha', 'ben']), 1);
  const [a, b] = ['asha', 'ben'].map((id) => ({
    ...node(''), row: Number((db.prepare('SELECT MIN(id) AS id FROM love_nodes WHERE user_id = ?').get(id) as { id: number }).id),
  }));
  assert.equal(loadMeaning(db).score(a, b), 1.8);
  stopReading(db, 'ben');
  assert.equal(loadMeaning(db).score(a, b), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM love_bonds').get()!.n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM love_nodes WHERE user_id = 'ben' AND subjects IS NOT NULL").get()!.n, 0);
  db.close();
});

test('someone who turns reading off, or leaves, while the model thinks is left out', async () => {
  const db = createDatabase(':memory:');
  member(db, 'asha', ASHA);
  member(db, 'ben', BEN);
  const slow: Decide = async (input, questions, timeoutMs) => {
    const reply = await DOGS.decide(input, questions, timeoutMs);
    if (Object.values(questions)[0].type === 'score') stopReading(db, 'ben');
    return reply;
  };
  await learnMeanings(db, slow, ['asha', 'ben']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM love_bonds').get()!.n, 0);
  db.close();
});

test('blocked people are never compared or seated together', async () => {
  const db = createDatabase(':memory:');
  const dropAt = BASE + DROP_PREPARE_MS;
  member(db, 'asha', ASHA, { seatAt: dropAt });
  member(db, 'ben', BEN, { seatAt: dropAt });
  addPairBlock(db, 'ben', 'asha', BASE);
  assert.equal(await prepareDrop(db, DOGS.decide, BASE), 0);
  assert.deepEqual(runDueDrops(db, dropAt, true), { tables: 0, unpaired: 2 });
  db.close();
});

test('the model can overrule a shared word, and common things stay weak however they are put', () => {
  const profile = (id: string, ...quotes: string[]): Profile => ({
    id, nodes: quotes.map((quote, i) => ({ ...node(quote), row: id.charCodeAt(0) * 10 + i })),
  });
  const meaning = (score: number | null, holders = 1): Meaning => ({ score: () => score, holders: () => holders });
  const [a, b] = [profile('a', 'I love my dog'), profile('b', 'I work like a dog')];
  const index = buildRarityIndex([a, b]);
  assert.ok(computeOverlap(a, b, index).raw > 0, 'the word alone matches');
  assert.equal(computeOverlap(a, b, index, meaning(0.1)).raw, 0);
  assert.equal(pairDrop([a, b], index, {}, meaning(0.1)).pairs.length, 0);
  assert.deepEqual(computeOverlap(a, b, index, meaning(null)), computeOverlap(a, b, index), 'never compared: as before');
  const rare = computeOverlap(a, b, index, meaning(1.8)).raw;
  assert.ok(computeOverlap(a, b, index, meaning(1.8, 30)).raw < rare / 2);
  assert.ok(computeOverlap(a, b, index, meaning(1)).raw < rare / 2);
});

test('a key alone turns on nothing, and the switch for members never turns on what they were not asked about', () => {
  const on = (env: NodeJS.ProcessEnv, production = true): string[] =>
    Object.entries(createDecisionsFromEnv(env, production)).filter(([, decide]) => decide).map(([name]) => name);
  const key = { OPENROUTER_API_KEY: 'k' };
  const every = 'wall-review,table-score,learning,matching';
  assert.deepEqual(on(key), []);
  assert.deepEqual(on({ MEMBER_LEARNING: 'on' }), []);
  assert.deepEqual(on({ ...key, MEMBER_LEARNING: 'off' }), []);
  assert.deepEqual(on({ ...key, MEMBER_LEARNING: 'on' }), ['learning']);
  assert.deepEqual(on({ ...key, MEMBER_LEARNING: 'on', DECISION_FEATURES: every }), ['learning']);
  assert.deepEqual(on({ ...key, DECISION_FEATURES: every }), []);
  assert.deepEqual(on({ ...key, DECISION_FEATURES: every }, false), ['wallReview', 'tableScore']);
});

test('someone who says no between two requests is left out of the next one', async () => {
  const db = createDatabase(':memory:');
  // Six people with 20 things each: 900 pairs, so six requests of which four go out together. Zed is in the last ones.
  const names = ['asha', 'ben', 'cleo', 'dev', 'eli', 'zed'];
  const add = db.prepare("INSERT INTO love_nodes (user_id, concept, label, category, quote) VALUES (?, ?, 'x', 'Quirks', ?)");
  for (const id of names) {
    member(db, id, []);
    for (let i = 0; i < 20; i += 1) add.run(id, `${id} ${i}`, `${id} thing ${i}`);
  }
  const requests: string[] = [];
  await learnMeanings(db, async (_input, questions) => {
    const list = Object.values(questions);
    const choosing = list[0].type === 'choice';
    if (!choosing) requests.push(list.map((question) => question.instructions).join('\n'));
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (!choosing) stopReading(db, 'zed');
    return Object.fromEntries(Object.keys(questions).map((key) => [key, choosing ? { choice: 'animals' } : { score: 1 }]));
  }, names);
  assert.ok(requests.slice(0, 4).join().includes('zed thing'));
  assert.ok(requests.length > 4 && !requests.slice(4).join().includes('zed thing'));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM love_bonds b JOIN love_nodes n ON n.id IN (b.a_id, b.b_id) WHERE n.user_id = 'zed'").get()!.n, 0);

  // Two members, more things than one request holds, and a no while the first is out.
  const quotes = Array.from({ length: 1_000 }, (_, i) => (i % 2 ? `Ben ${i}` : `Asha ${i}`));
  let bensYes = true;
  const sent: string[] = [];
  await findSubjects(async (_input, questions) => {
    sent.push(Object.values(questions).map((question) => question.instructions).join('\n'));
    await new Promise((resolve) => setTimeout(resolve, 5));
    bensYes = false;
    return {};
  }, quotes, () => (i) => bensYes || !quotes[i].startsWith('Ben'));
  assert.ok(sent[0].includes('Ben'));
  assert.equal(sent.length, 7);
  for (const later of sent.slice(4)) assert.ok(later.includes('Asha') && !later.includes('Ben'));
  db.close();
});
