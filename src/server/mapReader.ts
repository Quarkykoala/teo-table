/**
 * Reads what a member writes for prompts, so their Identity Map can respond (spec 009).
 * It can only score and choose: every quote is a run of the member's own words that we cut out ourselves.
 */

import { candidateQuotes, conceptFor, wholeThoughts, type Candidate, type SpokenAnswer } from '../lovemap/nodeExtractor.ts';
import { GROW_QUESTIONS } from '../lovemap/questions.ts';
import type { Category, LoveNode } from '../lovemap/types.ts';
import { BACKGROUND_MS, openRouterDecide, ReaderBusyError, WAITING_MS, type Decide, type Question, type Reply } from './decide.ts';

/** Something already on the map. */
export interface Known {
  id: number;
  quote: string;
}
/** A new quote, and where it belongs: the same as something known, or connected to up to two things. */
export interface Thought {
  node: LoveNode;
  same: number | null;
  links: number[];
}

export interface MapReader {
  /** The most telling quotes in map answers. Someone is waiting, so it gives up quickly. */
  pick: (answers: readonly SpokenAnswer[], max: number) => Promise<LoveNode[]>;
  /** The same for something posted on the wall, where only what says something lasting about its writer counts. */
  pickFromWall: (post: string, kind: 'answer' | 'prompt') => Promise<LoveNode[]>;
  place: (nodes: readonly LoveNode[], known: readonly Known[], waiting?: boolean) => Promise<Thought[]>;
  /** What belongs together on a new map, as pairs of ids, earlier first. */
  connect: (known: readonly Known[]) => Promise<Array<[number, number]>>;
  /** Which of these questions follows best from what is on the map. */
  nextQuestion: (known: readonly Known[], questionIds: readonly string[]) => Promise<string | null>;
}

/** Scores run from 0 to 3. */
const QUOTE_LEVELS = [
  'Filler, or a broken piece that starts or stops in the middle of a thought',
  'Generic, or it leaves the reader asking what "it", "them" or "that" is',
  'A complete thought that says something true about this person',
  'A complete thought that is specific and could only be this person',
];
const KEEP = 1.25;
/** An answer to a map question gives at least its best quote, if that is any good at all. */
const KEEP_BEST = 1;
const KEEP_FROM_WALL = 1.6;
/** Scores run from 0 to 2. */
const LASTING_LEVELS = [
  'Nothing about the writer: small talk, agreeing, thanking, not answering, or asking everyone a general question',
  'Only something passing: how today went, an errand, the weather',
  'Something lasting about the writer: what they love, do, keep, believe, remember or are like, also when they put it as a question',
];
const WORTH_KEEPING = 1.3;
const WALL_NODES = 2;
const PER_ANSWER = 4;
/** In words. Shorter than on the wall, so one answer can give several things. */
const LONGEST_FROM_ANSWER = 14;

/** Scores run from 0 to 2. */
const BOND_LEVELS = [
  'Unrelated',
  'Different things that share a theme, a feeling or a habit',
  'The same thing about this person, said again',
];
const CONNECTED = 0.9;
const SAME = 1.6;

const KINDS: Record<Category, string> = {
  Rituals: 'Something they do, or a moment they return to',
  Obsessions: 'Something they are fascinated by',
  Values: 'Something they believe',
  Quirks: 'Something odd or funny about them',
};

const isKind = (value: string | undefined): value is Category => value !== undefined && Object.hasOwn(KINDS, value);

export function createMapReader(decide: Decide): MapReader {
  const alone = (quote: string): Question => ({
    type: 'score',
    instructions: `How well does this quote work alone on the map: "${quote}"`,
    criteria: QUOTE_LEVELS,
  });
  const WILL_STAND_ALONE =
    'Short quotes from it will stand alone on a map of who this person is, read by someone who never saw the rest.';

  /** The best quotes that do not overlap, in the order they were said. */
  const choose = (
    list: readonly Candidate[],
    reply: Reply,
    rules: { keep: number; max: number; best?: number },
  ): Candidate[] => {
    const ranked = list
      .map((item, i) => ({ ...item, score: reply[`q${i}`]?.score ?? 0 }))
      .sort((a, b) => b.score - a.score || b.quote.length - a.quote.length);
    const chosen: typeof ranked = [];
    for (const item of ranked) {
      const enough = item.score >= rules.keep || (chosen.length === 0 && item.score >= (rules.best ?? Infinity));
      if (!enough || chosen.length === rules.max) break;
      if (!chosen.some((other) => item.from <= other.to && other.from <= item.to)) chosen.push(item);
    }
    return chosen.sort((a, b) => a.from - b.from);
  };
  const toNode = ({ quote, said }: Candidate, category: Category): LoveNode => ({ ...conceptFor(quote, category), quote, said });

  const bond = (a: string, b: string): Question => ({
    type: 'score',
    instructions: `How do these two things about one person relate? First: "${a}". Second: "${b}".`,
    criteria: BOND_LEVELS,
  });
  const ABOUT = 'These are short quotes from one person, in their own words, about who they are.';

  return {
    async pick(answers, max) {
      const picked = await Promise.all(
        answers.map(async ({ text, defaultCategory }) => {
          const whole = wholeThoughts(text, LONGEST_FROM_ANSWER);
          const known = new Set(whole.map(({ quote }) => quote));
          const list = [...whole, ...candidateQuotes(text).filter(({ quote }) => !known.has(quote))];
          if (list.length === 0) return [];
          const reply = await decide(
            `Someone answered a question about who they are:\n"${text}"\n\n${WILL_STAND_ALONE}`,
            Object.fromEntries(list.map((item, i) => [`q${i}`, alone(item.quote)])),
            WAITING_MS,
          );
          // Pieces cut out of a longer statement only count when no whole one will do.
          const kept = choose(whole, reply, { keep: KEEP, max: PER_ANSWER });
          return (kept.length ? kept : choose(list, reply, { keep: KEEP, best: KEEP_BEST, max: PER_ANSWER })).map((item) =>
            toNode(item, defaultCategory),
          );
        }),
      );
      const unique = new Map<string, LoveNode>();
      for (const node of picked.flat()) if (!unique.has(node.id)) unique.set(node.id, node);
      return [...unique.values()].slice(0, max);
    },

    async pickFromWall(post, kind) {
      const list = wholeThoughts(post);
      if (list.length === 0) return [];
      const reply = await decide(
        `Someone ${kind === 'prompt' ? 'asked everyone a question' : 'answered a question'} on a shared wall:\n"${post}"\n\n${WILL_STAND_ALONE}`,
        {
          lasting: { type: 'score', instructions: 'What does this post tell us about the person who wrote it?', criteria: LASTING_LEVELS },
          kind: { type: 'choice', instructions: 'What kind of thing about the writer is this?', criteria: KINDS },
          ...Object.fromEntries(list.map((item, i) => [`q${i}`, alone(item.quote)])),
        },
        BACKGROUND_MS,
      );
      if ((reply.lasting?.score ?? 0) < WORTH_KEEPING) return [];
      const category = reply.kind?.choice;
      return choose(list, reply, { keep: KEEP_FROM_WALL, max: WALL_NODES }).map((item) => {
        const node = toNode(item, 'Quirks');
        return isKind(category) ? { ...node, category } : node;
      });
    },

    async place(nodes, known, waiting = false) {
      if (nodes.length === 0 || known.length === 0) return nodes.map((node) => ({ node, same: null, links: [] }));
      const reply = await decide(
        ABOUT,
        Object.fromEntries(nodes.flatMap((node, i) => known.map((other, j) => [`b${i}_${j}`, bond(other.quote, node.quote)]))),
        waiting ? WAITING_MS : BACKGROUND_MS,
      );
      return nodes.map((node, i) => {
        const bonds = known
          .map((other, j) => ({ id: other.id, score: reply[`b${i}_${j}`]?.score ?? 0 }))
          .sort((a, b) => b.score - a.score);
        return {
          node,
          same: bonds[0].score >= SAME ? bonds[0].id : null,
          links: bonds.filter(({ score }) => score >= CONNECTED).slice(0, 2).map(({ id }) => id),
        };
      });
    },

    async connect(known) {
      const pairs = known.flatMap((later, j) => known.slice(0, j).map((earlier) => ({ earlier, later })));
      if (pairs.length === 0) return [];
      const reply = await decide(
        ABOUT,
        Object.fromEntries(pairs.map(({ earlier, later }, i) => [`p${i}`, bond(earlier.quote, later.quote)])),
        BACKGROUND_MS,
      );
      const scored = pairs
        .map(({ earlier, later }, i) => ({ a: earlier.id, b: later.id, score: reply[`p${i}`]?.score ?? 0 }))
        .filter(({ score }) => score >= CONNECTED)
        .sort((x, y) => y.score - x.score);
      return scored
        .filter((pair, i) => scored.slice(0, i).filter((other) => other.b === pair.b).length < 2)
        .map(({ a, b }): [number, number] => [a, b]);
    },

    async nextQuestion(known, questionIds) {
      const open = GROW_QUESTIONS.filter((question) => questionIds.includes(question.id));
      if (open.length < 2 || known.length === 0) return null;
      const ask = (list: typeof open): Question => ({
        type: 'choice',
        instructions: 'Which question would this person most enjoy answering next, because it follows what they care about without repeating it?',
        criteria: Object.fromEntries(list.map((question) => [question.id, question.text])),
      });
      // Models lean towards the first option, so it is asked in both directions.
      const reply = await decide(
        `${ABOUT}\n${known.map((item) => `- "${item.quote}"`).join('\n')}`,
        { next: ask(open), back: ask([...open].reverse()) },
        BACKGROUND_MS,
      );
      const chance = (id: string): number =>
        [reply.next, reply.back].reduce((sum, answer) => sum + (answer?.probabilities?.[id] ?? Number(answer?.choice === id)), 0);
      const [best] = open.map(({ id }) => ({ id, chance: chance(id) })).sort((a, b) => b.chance - a.chance);
      return best.chance > 0 ? best.id : null;
    },
  };
}

/** Null without a key: maps are then made by the word list alone, and members are not offered the choice. */
export function createMapReaderFromEnv(env: NodeJS.ProcessEnv): MapReader | null {
  const key = env.OPENROUTER_API_KEY?.trim();
  return key ? createMapReader(openRouterDecide(key)) : null;
}

/** One job at a time, after the member already has their reply. A failed job is dropped: the map just stays as it was. */
export function createMapQueue(retryMs = 60_000): {
  /** `otherwise` runs instead when the job cannot be done. */
  add: (job: () => Promise<void>, otherwise?: () => void) => void;
  idle: () => Promise<void>;
} {
  let work: Promise<void> = Promise.resolve();
  const run = async (job: () => Promise<void>, otherwise: () => void): Promise<void> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await job();
      } catch (error) {
        if (!(error instanceof ReaderBusyError) || attempt === 2) {
          console.warn(`[map-reader] skipped: ${error instanceof Error ? error.name + ' ' + error.message.slice(0, 80) : 'unknown'}`);
          otherwise();
          return;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, retryMs).unref();
        });
      }
    }
  };
  let waiting = 0;
  return {
    add(job, otherwise = () => {}) {
      // Better to do without for a few than to grow without end if the reader is down.
      if (waiting >= 200) {
        otherwise();
        return;
      }
      waiting += 1;
      work = work.then(() => run(job, otherwise)).finally(() => {
        waiting -= 1;
      });
    },
    idle: () => work,
  };
}
