/**
 * Compares decision models with today's rules on made-up people (spec 010). Spends a little real money.
 *
 *   OPENROUTER_API_KEY=... node scripts/decisions/eval.ts pairs [fresh] [jev]
 */

import { buildRarityIndex, computeOverlap, NEAR } from '../../src/lovemap/matchingEngine.ts';
import { conceptFor } from '../../src/lovemap/nodeExtractor.ts';
import { GEMINI, openRouterDecide } from '../../src/server/decide.ts';
import { comparePairs, findSubjects } from '../../src/server/meaning.ts';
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

const started = performance.now();
if (what === 'pairs') await pairs(options.includes('fresh') ? FRESH : TUNING);
console.log(`\n${model.model}: ${requests} requests, $${dollars.toFixed(5)}, ${Math.round(performance.now() - started)} ms`);
