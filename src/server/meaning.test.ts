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
import { saveLoveMap, setReading } from './loveMap.ts';
import { learnMeanings, loadMeaning } from './meaning.ts';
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
  saveLoveMap(db, id, quotes.map(node), BASE, [], reading);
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
  setReading(db, 'ben', true);
  assert.equal(await learnMeanings(db, model.decide, ['asha', 'ben']), 1);
  const [a, b] = ['asha', 'ben'].map((id) => ({
    ...node(''), row: Number((db.prepare('SELECT MIN(id) AS id FROM love_nodes WHERE user_id = ?').get(id) as { id: number }).id),
  }));
  assert.equal(loadMeaning(db).score(a, b), 1.8);
  setReading(db, 'ben', false);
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
    if (Object.values(questions)[0].type === 'score') setReading(db, 'ben', false);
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

test('nothing is on without a key and a named feature, and never in production', () => {
  const env = { OPENROUTER_API_KEY: 'k', DECISION_FEATURES: 'matching, nonsense' };
  assert.deepEqual([...createDecisionsFromEnv(env, false)!.features], ['matching']);
  assert.equal(createDecisionsFromEnv(env, true), null);
  assert.equal(createDecisionsFromEnv({ OPENROUTER_API_KEY: 'k' }, false), null);
  assert.equal(createDecisionsFromEnv({ DECISION_FEATURES: 'matching' }, false), null);
});
