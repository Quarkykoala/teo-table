/**
 * Matching by meaning (spec 010): "definitely a dog person" and "I miss my labrador" share no word, but belong together.
 * Each thing on a map is sorted once into a few subjects, so only pairs with a subject in common are compared.
 * What was found is saved, so a pair is only ever asked about once and the drop itself never waits for a model.
 */

import type { DatabaseSync } from 'node:sqlite';
import { SAME, type Meaning } from '../lovemap/matchingEngine.ts';
import type { LoveNode } from '../lovemap/types.ts';
import { BACKGROUND_MS, type Decide, type Question, type Reply } from './decide.ts';
import { READERS } from './loveMap.ts';
import { isPairBlocked } from './tableSafety.ts';

const SUBJECTS: Record<string, string> = {
  animals: 'Pets, animals, birds, sea creatures or insects',
  plants: 'Plants, gardens and growing things',
  water: 'The sea, swimming, rivers, boats or beaches',
  outdoors: 'Mountains, hiking, camping, nature and landscapes',
  weather: 'Weather, rain, cold, heat and seasons',
  sky: 'Night, stars and space',
  exercise: 'Sport, running, the gym, dancing and using the body',
  cooking: 'Cooking, baking and recipes',
  eating: 'Food and drink they love, restaurants, coffee and tea',
  books: 'Books, reading, writing, letters and poetry',
  screen: 'Films, series, documentaries and video games',
  music: 'Music, singing, instruments and concerts',
  art: 'Drawing, painting, photography, design and architecture',
  making: 'Making, building, sewing or repairing things by hand',
  machines: 'Machines, cars, motorbikes, gadgets and computers',
  travel: 'Travel, trains, maps, places and moving around',
  words: 'Languages, words and learning a language',
  knowledge: 'Science, history, facts and going deep into a topic',
  puzzles: 'Puzzles, board games, cards and playing',
  collecting: 'Collecting, keeping old things, souvenirs and nostalgia',
  home: 'Home, cleaning, order and household habits',
  sleep: 'Sleep, early mornings, late nights and time of day',
  family: 'Parents, grandparents, children and relatives',
  friends: 'Friends, keeping in touch, parties and being with people',
  solitude: 'Being alone, quiet, silence and needing space',
  romance: 'Love, marriage, dating and weddings',
  kindness: 'Kindness, manners, fairness and how to treat others',
  honesty: 'Honesty, promises, trust and loyalty',
  time: 'Being on time, planning, lateness and patience',
  feelings: 'Crying, being moved, worry, calm and strong feelings',
  humour: 'Jokes, laughing and being silly',
  change: 'Work, ambition, starting over, courage and changing their mind',
  belief: 'Faith, politics, money and how to live',
  body: 'Health, looks, clothes and body',
  other: 'None of these',
};
/** A thing belongs to every subject the model gives at least this chance, up to three. */
const SUBJECT_AT = 0.08;
const SUBJECTS_EACH = 3;

const LEVELS = [
  'Nothing in common: different subjects, one word used with two meanings, or opposite feelings about the same thing',
  'Something in common: the same wider interest, habit, feeling or belief, each in their own way',
  'The same love, habit, feeling or belief, even if the words are different',
];

const BATCH = 150;
const AT_ONCE = 4;
/** Between two people, and in one go. Whatever is left waits for the next round. */
const PAIRS_EACH = 60;
const PAIRS_AT_ONCE = 3_000;

/** Says, at the moment it is called, which of the questions may still be asked. */
type Allowed = () => (index: number) => boolean;
const ANY: Allowed = () => () => true;

/** Many small questions in few requests, a few requests at a time. `allowed` is asked again before every request. */
async function askAll(decide: Decide, input: string, questions: readonly Question[], allowed: Allowed): Promise<Array<Reply[string]>> {
  const answers: Array<Reply[string]> = [];
  const starts = Array.from({ length: Math.ceil(questions.length / BATCH) }, (_, i) => i * BATCH);
  const work = async (): Promise<void> => {
    for (let start = starts.shift(); start !== undefined; start = starts.shift()) {
      const may = allowed();
      const batch = questions.slice(start, start + BATCH).map((question, i) => ({ question, at: start + i }));
      const asked = batch.filter(({ at }) => may(at));
      const reply = asked.length
        ? await decide(input, Object.fromEntries(asked.map(({ question, at }) => [`q${at}`, question])), BACKGROUND_MS)
        : {};
      for (const { at } of batch) answers[at] = reply[`q${at}`] ?? {};
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return answers;
}

/** The subjects each quote belongs to, most likely first. */
export async function findSubjects(decide: Decide, quotes: readonly string[], allowed = ANY): Promise<string[][]> {
  const answers = await askAll(
    decide,
    'These are short quotes from people, in their own words, about who they are.',
    quotes.map((quote) => ({ type: 'choice', instructions: `What is this person talking about: "${quote}"`, criteria: SUBJECTS })),
    allowed,
  );
  return answers.map(({ choice, probabilities }) => {
    const likely = Object.entries(probabilities ?? {})
      .filter(([, chance]) => chance >= SUBJECT_AT)
      .sort((a, b) => b[1] - a[1])
      .map(([subject]) => subject);
    return (likely.length ? likely : choice ? [choice] : []).filter((subject) => subject !== 'other').slice(0, SUBJECTS_EACH);
  });
}

/** How much each pair of quotes has in common, from 0 to 2. Null where there was no answer. */
export async function comparePairs(
  decide: Decide,
  pairs: ReadonlyArray<readonly [string, string]>,
  allowed = ANY,
): Promise<Array<number | null>> {
  const answers = await askAll(
    decide,
    'Two people who have never met each said something about themselves. We look for real common ground between them.',
    pairs.map(([a, b]) => ({
      type: 'score',
      instructions: `What do these two people have in common? One said: "${a}". The other said: "${b}".`,
      criteria: LEVELS,
    })),
    allowed,
  );
  return answers.map(({ score }) => score ?? null);
}

interface Thing {
  id: number;
  userId: string;
  concept: string;
  theme: string | null;
  quote: string;
  subjects: string | null;
}

/** The cheap first step: only things that could plausibly belong together, the likeliest first. */
function likelyPairs(mine: readonly Thing[], theirs: readonly Thing[]): Array<[Thing, Thing]> {
  const found: Array<{ pair: [Thing, Thing]; order: number }> = [];
  for (const a of mine) {
    const of = JSON.parse(a.subjects ?? '[]') as string[];
    for (const b of theirs) {
      const their = JSON.parse(b.subjects ?? '[]') as string[];
      const places = of.flatMap((subject, i) => (their.includes(subject) ? [i + their.indexOf(subject)] : []));
      // What the word list would match is always checked, because it is sometimes wrong.
      const order = a.concept === b.concept ? -2 : a.theme !== null && a.theme === b.theme ? -1 : Math.min(...places);
      if (order !== Infinity) found.push({ pair: a.id < b.id ? [a, b] : [b, a], order });
    }
  }
  return found.sort((a, b) => a.order - b.order).slice(0, PAIRS_EACH).map(({ pair }) => pair);
}

/**
 * Finds and saves what these members have in common. Only members who said yes are read, nobody blocked is
 * compared, and nothing already known is asked again. Returns how many pairs it asked about.
 */
export async function learnMeanings(db: DatabaseSync, decide: Decide, userIds: readonly string[]): Promise<number> {
  const load = db.prepare(
    `SELECT n.id, n.user_id AS userId, n.concept, n.theme, n.quote, n.subjects
       FROM love_nodes n WHERE n.user_id = ? AND n.user_id IN (${READERS}) ORDER BY n.id`,
  );
  const readers = db.prepare(READERS);
  const mayRead = (): ((thing: Thing) => boolean) => {
    const now = new Set(readers.all().map((row) => row.user_id));
    return ({ userId }) => now.has(userId);
  };
  const things = () => userIds.map((id) => load.all(id) as unknown as Thing[]).filter((list) => list.length > 0);
  if (things().length < 2) return 0;
  const unsorted = things().flat().filter((thing) => thing.subjects === null);
  if (unsorted.length > 0) {
    const subjects = await findSubjects(decide, unsorted.map((thing) => thing.quote), () => {
      const may = mayRead();
      return (i) => may(unsorted[i]);
    });
    const save = db.prepare(`UPDATE love_nodes SET subjects = ? WHERE id = ? AND user_id IN (${READERS})`);
    unsorted.forEach((thing, i) => save.run(JSON.stringify(subjects[i]), thing.id));
  }
  // Read again: things may have been taken off a map in the meantime.
  const people = things();
  const known = db.prepare('SELECT 1 FROM love_bonds WHERE a_id = ? AND b_id = ?');
  const pairs = people
    .flatMap((mine, i) =>
      people.slice(i + 1).flatMap((theirs) => (isPairBlocked(db, mine[0].userId, theirs[0].userId) ? [] : likelyPairs(mine, theirs))),
    )
    .filter(([a, b]) => !known.get(a.id, b.id))
    .slice(0, PAIRS_AT_ONCE);
  if (pairs.length === 0) return 0;
  const scores = await comparePairs(decide, pairs.map(([a, b]) => [a.quote, b.quote]), () => {
    const may = mayRead();
    return (i) => pairs[i].every(may);
  });
  const save = db.prepare(
    `INSERT OR IGNORE INTO love_bonds (a_id, b_id, score)
     SELECT a.id, b.id, ? FROM love_nodes a, love_nodes b
      WHERE a.id = ? AND b.id = ? AND a.user_id IN (${READERS}) AND b.user_id IN (${READERS})`,
  );
  pairs.forEach(([a, b], i) => {
    if (scores[i] !== null) save.run(scores[i], a.id, b.id);
  });
  return pairs.length;
}

/** Everything found so far between members who still say yes, for the matching engine. */
export function loadMeaning(db: DatabaseSync): Meaning {
  const rows = db
    .prepare(
      `SELECT l.a_id AS a, l.b_id AS b, l.score, na.user_id AS aUser, nb.user_id AS bUser
         FROM love_bonds l JOIN love_nodes na ON na.id = l.a_id JOIN love_nodes nb ON nb.id = l.b_id
        WHERE na.user_id IN (${READERS}) AND nb.user_id IN (${READERS})`,
    )
    .all() as unknown as Array<{ a: number; b: number; score: number; aUser: string; bUser: string }>;
  const scores = new Map<string, number>();
  const holders = new Map<number, Set<string>>();
  for (const { a, b, score, aUser, bUser } of rows) {
    scores.set(`${a} ${b}`, Number(score));
    if (score < SAME) continue;
    for (const [id, other] of [[a, bUser], [b, aUser]] as const) holders.set(id, (holders.get(id) ?? new Set()).add(other));
  }
  const row = (node: LoveNode): number => node.row ?? -1;
  return {
    score: (one, two) => scores.get(`${Math.min(row(one), row(two))} ${Math.max(row(one), row(two))}`) ?? null,
    holders: (node) => 1 + (holders.get(row(node))?.size ?? 0),
  };
}

