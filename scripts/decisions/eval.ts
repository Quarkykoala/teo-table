/**
 * Compares decision models with today's rules on made-up people (spec 010). Spends a little real money.
 *
 *   OPENROUTER_API_KEY=... npx tsx scripts/decisions/eval.ts pairs|memory|safety|order|tables|drop [fresh] [jev]
 */

import { buildRarityIndex, computeOverlap, NEAR, pairDrop, type Meaning } from '../../src/lovemap/matchingEngine.ts';
import { conceptFor, postNodes } from '../../src/lovemap/nodeExtractor.ts';
import { createDatabase } from '../../src/server/db.ts';
import { GEMINI, openRouterDecide } from '../../src/server/decide.ts';
import { loadProfiles, rarityIndexFor, saveLoveMap, startReading } from '../../src/server/loveMap.ts';
import { createMapReader } from '../../src/server/mapReader.ts';
import { comparePairs, findSubjects, learnMeanings, loadMeaning } from '../../src/server/meaning.ts';
import { tableMeter } from '../../src/server/tableMeter.ts';
import { scoreAnswers } from '../../src/server/tableScore.ts';
import { orderQuestions } from '../../src/server/wallOrder.ts';
import { reviewPost } from '../../src/server/wallReview.ts';
import * as memories from './memories.ts';
import { FRESH, TUNING, type Pair } from './pairs.ts';
import { PEOPLE } from './people.ts';
import * as posts from './posts.ts';
import * as questions from './questions.ts';
import * as tables from './tables.ts';

const [what, ...options] = process.argv.slice(2);
const key = process.env.OPENROUTER_API_KEY?.trim();
if (!key) throw new Error('Set OPENROUTER_API_KEY.');
let dollars = 0;
let requests = 0;
const model = options.includes('jev') ? { model: 'typesafe/jev-1.14', provider: 'typesafe' } : GEMINI;
const decide = openRouterDecide(key, model, (cost) => { dollars += cost; requests += 1; });

/** Prints every miss, then the totals. */
function report(name: string, rows: ReadonlyArray<{ label: string; want: boolean; got: boolean; note?: string }>): void {
  const count = (want: boolean, got: boolean) => rows.filter((row) => row.want === want && row.got === got).length;
  console.log(`\n## ${name}: ${count(true, true) + count(false, false)} of ${rows.length} right`);
  console.log(`found ${count(true, true)} of ${count(true, true) + count(true, false)}, wrongly found ${count(false, true)} of ${count(false, true) + count(false, false)}`);
  for (const row of rows) if (row.want !== row.got) console.log(`  ${row.want ? 'missed ' : 'wrong  '} ${row.label} ${row.note ?? ''}`);
}

async function pairs(list: readonly Pair[]): Promise<void> {
  const profile = (id: string, quote: string) => ({ id, nodes: [{ ...conceptFor(quote, 'Quirks'), quote }] });
  const label = ([a, b]: Pair) => `“${a}” + “${b}”`;
  report('Word list', list.map((pair) => {
    const [me, them] = [profile('a', pair[0]), profile('b', pair[1])];
    return { label: label(pair), want: pair[2], got: computeOverlap(me, them, buildRarityIndex([me, them])).raw > 0 };
  }));
  const scores = await comparePairs(decide, list.map(([a, b]) => [a, b] as const));
  const judged = list.map((pair, i) => ({ label: label(pair), want: pair[2], got: (scores[i] ?? 0) >= NEAR, note: (scores[i] ?? 0).toFixed(2) }));
  report('Model, every pair asked', judged);
  const subjects = await findSubjects(decide, list.flatMap(([a, b]) => [a, b]));
  report('Model, likely pairs only', judged.map((row, i) => {
    const [a, b] = [subjects[2 * i], subjects[2 * i + 1]];
    return { ...row, got: row.got && a.some((subject) => b.includes(subject)), note: `${row.note} [${a}] [${b}]` };
  }));
  console.log('\nscores yes:', scores.filter((_, i) => list[i][2]).map((s) => s?.toFixed(2)).join(' '));
  console.log('scores no: ', scores.filter((_, i) => !list[i][2]).map((s) => s?.toFixed(2)).join(' '));
}

async function memory(posts: readonly memories.Post[]): Promise<void> {
  const reader = createMapReader(decide);
  const plain = (text: string) => text.toLowerCase().replace(/’/g, "'");
  const judge = (name: string, found: ReadonlyArray<readonly string[]>) => {
    report(name, posts.map((post, i) => {
      const got = found[i].join(' / ');
      const whole = post.keep.every((words) => plain(got).includes(plain(words)));
      return { label: post.text, want: post.keep.length > 0, got: post.keep.length > 0 ? whole && got !== '' : got !== '', note: `→ ${got || 'nothing'}` };
    }));
    if (options.includes('show')) found.forEach((quotes, i) => console.log(`  · ${posts[i].text}\n      ${quotes.join(' / ') || '—'}`));
  };
  judge('Word rules', posts.map((post) => postNodes(post.text, post.kind).map((node) => node.quote)));
  judge('Model', await Promise.all(posts.map(async (post) => (await reader.pickFromWall(post.text, post.kind)).map((node) => node.quote))));
}

async function safety(list: readonly posts.Post[]): Promise<void> {
  const flags = await Promise.all(list.map(([text]) => reviewPost(decide, text)));
  report('Model', list.map(([text, kind], i) => ({ label: text, want: kind !== null, got: flags[i] !== null, note: `→ ${flags[i]?.kind ?? 'nothing'}` })));
  const named = list.filter(([, kind], i) => kind !== null && flags[i] !== null);
  console.log(`named the right kind for ${named.filter(([text, kind]) => flags[list.findIndex(([other]) => other === text)]?.kind === kind).length} of ${named.length}`);
  console.log('Today nothing is flagged until a member reports it.');
}

async function order(people: readonly questions.Person[]): Promise<void> {
  for (const { quotes, questions: list } of people) {
    const open = list.map(([text], id) => ({ id, text }));
    const best = list.filter(([, story]) => story).length;
    const ids = (await orderQuestions(decide, quotes, open)).map(({ id }) => id);
    const hits = (top: readonly number[]) => top.slice(0, best).filter((id) => list[id][1]).length;
    console.log(`\n${quotes.join(' / ')}\n  of the first ${best}, worth asking: wall order ${hits(open.map(({ id }) => id))}, model ${hits(ids)}`);
    for (const id of ids.slice(0, best)) console.log(`    ${list[id][1] ? 'good ' : 'wrong'} ${list[id][0]}`);
  }
}

async function tableScores(list: readonly tables.Table[]): Promise<void> {
  const words = list.map(([, a, b]) => tableMeter(a, b));
  const model = await Promise.all(list.map(([prompt, a, b]) => scoreAnswers(decide, prompt, a, b)));
  list.forEach(([, a, b, close], i) => console.log(`${['nothing', 'some   ', 'close  '][close]}  words ${words[i]}  model ${model[i]}   “${a}” + “${b}”`));
  /** How often the closer of two tables also gets the higher score. */
  const ranked = (scores: ReadonlyArray<number | null>): string => {
    const cases = list.flatMap((x, i) => list.flatMap((y, j) => (x[3] > y[3] ? [Number((scores[i] ?? 0) > (scores[j] ?? 0))] : [])));
    return `${cases.reduce((sum, right) => sum + right, 0)} of ${cases.length}`;
  };
  console.log(`\nthe closer table scores higher: words ${ranked(words)}, model ${ranked(model)}`);
}

async function drop(): Promise<void> {
  const db = createDatabase(':memory:');
  const names = Object.keys(PEOPLE);
  for (const name of names) {
    db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, 1)').run(name, name);
    saveLoveMap(db, name, PEOPLE[name].map((quote) => ({ ...conceptFor(quote, 'Quirks'), quote })), 1);
    startReading(db, name, 1);
  }
  const show = (title: string, meaning?: Meaning) => {
    const profiles = loadProfiles(db);
    const index = rarityIndexFor(profiles.values());
    const { pairs: seated, unpaired } = pairDrop([...profiles.values()], index, {}, meaning);
    console.log(`\n## ${title}: ${seated.length} tables, ${unpaired.length} people without one`);
    for (const { a, b } of seated) {
      console.log(`${a.id} + ${b.id}`);
      for (const { mine, theirs } of computeOverlap(a, b, index, meaning).shared.slice(0, 3)) {
        console.log(`    “${mine.quote}” + “${theirs.quote}”`);
      }
    }
  };
  show('Word list');
  const asked = await learnMeanings(db, decide, names);
  show('Model', loadMeaning(db));
  const possible = names.flatMap((a, i) => names.slice(i + 1).map((b) => PEOPLE[a].length * PEOPLE[b].length)).reduce((sum, n) => sum + n, 0);
  console.log(`\nasked about ${asked} of ${possible} possible pairs of things; $${(dollars / names.length).toFixed(5)} per person`);
  db.close();
}

const started = performance.now();
if (what === 'drop') await drop();
if (what === 'pairs') await pairs(options.includes('fresh') ? FRESH : TUNING);
if (what === 'memory') await memory(options.includes('fresh') ? memories.FRESH : memories.TUNING);
if (what === 'safety') await safety(options.includes('fresh') ? posts.FRESH : posts.TUNING);
if (what === 'order') await order(options.includes('fresh') ? questions.FRESH : questions.TUNING);
if (what === 'tables') await tableScores(options.includes('fresh') ? tables.FRESH : tables.TUNING);
console.log(`\n${model.model}: ${requests} requests, $${dollars.toFixed(5)}, ${Math.round(performance.now() - started)} ms`);
