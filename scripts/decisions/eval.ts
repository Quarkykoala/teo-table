/**
 * Compares decision models with today's rules on made-up people (spec 010). Spends a little real money.
 *
 *   OPENROUTER_API_KEY=... npx tsx scripts/decisions/eval.ts pairs|memory [fresh] [jev]
 */

import { buildRarityIndex, computeOverlap, NEAR } from '../../src/lovemap/matchingEngine.ts';
import { conceptFor, postNodes } from '../../src/lovemap/nodeExtractor.ts';
import { GEMINI, openRouterDecide } from '../../src/server/decide.ts';
import { comparePairs, findSubjects } from '../../src/server/meaning.ts';
import { createMapReader } from '../../src/server/mapReader.ts';
import * as memories from './memories.ts';
import { FRESH, TUNING, type Pair } from './pairs.ts';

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

const started = performance.now();
if (what === 'pairs') await pairs(options.includes('fresh') ? FRESH : TUNING);
if (what === 'memory') await memory(options.includes('fresh') ? memories.FRESH : memories.TUNING);
console.log(`\n${model.model}: ${requests} requests, $${dollars.toFixed(5)}, ${Math.round(performance.now() - started)} ms`);
