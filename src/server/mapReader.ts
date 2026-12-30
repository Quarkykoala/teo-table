/**
 * Reads what a member writes for prompts, so their Identity Map can respond (spec 009).
 * It can only score and choose: every quote is a run of the member's own words that we cut out ourselves.
 */

import { candidateQuotes, conceptFor, type SpokenAnswer } from '../lovemap/nodeExtractor.ts';
import { GROW_QUESTIONS } from '../lovemap/questions.ts';
import type { Category, LoveNode } from '../lovemap/types.ts';

type Question =
  | { type: 'score'; instructions: string; criteria: string[] }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> };
type Reply = Record<string, { score?: number; choice?: string }>;
export type Decide = (input: string, questions: Record<string, Question>, timeoutMs: number) => Promise<Reply>;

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
  /** The same for an answer on the wall, where only something clearly personal counts. */
  pickFromWall: (answer: string) => Promise<LoveNode[]>;
  place: (nodes: readonly LoveNode[], known: readonly Known[], waiting?: boolean) => Promise<Thought[]>;
  /** What belongs together on a new map, as pairs of ids, earlier first. */
  connect: (known: readonly Known[]) => Promise<Array<[number, number]>>;
  /** Which of these questions follows best from what is on the map. */
  nextQuestion: (known: readonly Known[], questionIds: readonly string[]) => Promise<string | null>;
}

/** Scores run from 0 to 3. */
const QUOTE_LEVELS = [
  'Filler, or a broken piece that starts or stops in the middle of a thought',
  'Understandable, but generic or missing part of the thought',
  'A complete thought that says something true about this person',
  'A complete thought that is specific and could only be this person',
];
const KEEP = 1.25;
/** An answer to a map question gives at least its best quote, if that is any good at all. */
const KEEP_BEST = 1;
const KEEP_FROM_WALL = 1.6;
const WALL_NODES = 2;
const PER_ANSWER = 4;

/** Scores run from 0 to 2. */
const BOND_LEVELS = [
  'Unrelated',
  'Different things that share a theme, a feeling or a habit',
  'The same thing about this person, said again',
];
const CONNECTED = 0.9;
const SAME = 1.6;

const WAITING_MS = 4_000;
const BACKGROUND_MS = 20_000;

const KINDS: Record<Category, string> = {
  Rituals: 'Something they do, or a moment they return to',
  Obsessions: 'Something they are fascinated by',
  Values: 'Something they believe',
  Quirks: 'Something odd or funny about them',
};

const isKind = (value: string | undefined): value is Category => value !== undefined && Object.hasOwn(KINDS, value);

export function createMapReader(decide: Decide): MapReader {
  const best = async (
    text: string,
    context: string,
    category: Category,
    rules: { keep: number; max: number; best?: number; timeoutMs: number },
  ): Promise<LoveNode[]> => {
    const list = candidateQuotes(text);
    if (list.length === 0) return [];
    const reply = await decide(
      `${context}\n\nShort quotes from the answer will stand alone on a map of who this person is, read by someone who never saw the answer.`,
      Object.fromEntries(
        list.map((item, i) => [
          `q${i}`,
          { type: 'score', instructions: `How well does this quote work alone on the map: "${item.quote}"`, criteria: QUOTE_LEVELS },
        ]),
      ),
      rules.timeoutMs,
    );
    const ranked = list
      .map((item, i) => ({ ...item, score: reply[`q${i}`]?.score ?? 0 }))
      .sort((a, b) => b.score - a.score || b.quote.length - a.quote.length);
    const chosen: typeof ranked = [];
    for (const item of ranked) {
      const enough = item.score >= rules.keep || (chosen.length === 0 && item.score >= (rules.best ?? Infinity));
      if (!enough || chosen.length === rules.max) break;
      if (!chosen.some((other) => item.from <= other.to && other.from <= item.to)) chosen.push(item);
    }
    return chosen
      .sort((a, b) => a.from - b.from)
      .map((item) => ({ ...conceptFor(item.quote, category), quote: item.quote, said: item.said }));
  };

  const bond = (a: string, b: string): Question => ({
    type: 'score',
    instructions: `How do these two things about one person relate? First: "${a}". Second: "${b}".`,
    criteria: BOND_LEVELS,
  });
  const ABOUT = 'These are short quotes from one person, in their own words, about who they are.';

  return {
    async pick(answers, max) {
      const picked = await Promise.all(
        answers.map((answer) =>
          best(answer.text, `Someone answered a question about who they are:\n"${answer.text}"`, answer.defaultCategory, {
            keep: KEEP,
            best: KEEP_BEST,
            max: PER_ANSWER,
            timeoutMs: WAITING_MS,
          }),
        ),
      );
      const unique = new Map<string, LoveNode>();
      for (const node of picked.flat()) if (!unique.has(node.id)) unique.set(node.id, node);
      return [...unique.values()].slice(0, max);
    },

    async pickFromWall(answer) {
      const nodes = await best(answer, `Someone answered a question on a shared wall:\n"${answer}"`, 'Quirks', {
        keep: KEEP_FROM_WALL,
        max: WALL_NODES,
        timeoutMs: BACKGROUND_MS,
      });
      if (nodes.length === 0) return [];
      const reply = await decide(
        ABOUT,
        Object.fromEntries(
          nodes.map((node, i) => [`k${i}`, { type: 'choice', instructions: `What kind of thing is this: "${node.quote}"`, criteria: KINDS }]),
        ),
        BACKGROUND_MS,
      );
      return nodes.map((node, i) => {
        const kind = reply[`k${i}`]?.choice;
        return isKind(kind) ? { ...node, category: kind } : node;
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
      const reply = await decide(
        `${ABOUT}\n${known.map((item) => `- "${item.quote}"`).join('\n')}`,
        {
          next: {
            type: 'choice',
            instructions: 'Which question would this person most enjoy answering next, because it follows what they care about without repeating it?',
            criteria: Object.fromEntries(open.map((question) => [question.id, question.text])),
          },
        },
        BACKGROUND_MS,
      );
      const choice = reply.next?.choice;
      return open.some((question) => question.id === choice) ? (choice as string) : null;
    },
  };
}

export class ReaderBusyError extends Error {}

/**
 * Gemini Decision 2 through OpenRouter. It scores and chooses; it has no way to write text. Only Google's own
 * servers may answer, and only while they do not collect what is sent. Errors never carry what was sent.
 */
export function openRouterDecide(apiKey: string): Decide {
  return async (state, questions, timeoutMs) => {
    const response = await fetch('https://openrouter.ai/api/alpha/decisions', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'google/gemini-decision-2',
        state,
        questions,
        provider: { only: ['google-vertex'], data_collection: 'deny' },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const message = `OpenRouter answered ${response.status}`;
      throw response.status === 429 || response.status >= 500 ? new ReaderBusyError(message) : new Error(message);
    }
    const { answers } = (await response.json()) as { answers?: Reply };
    if (!answers) throw new Error('OpenRouter sent no answers');
    return answers;
  };
}

/** Null without a key: maps are then made by the word list alone, and members are not offered the choice. */
export function createMapReaderFromEnv(env: NodeJS.ProcessEnv): MapReader | null {
  const key = env.OPENROUTER_API_KEY?.trim();
  return key ? createMapReader(openRouterDecide(key)) : null;
}

/** One job at a time, after the member already has their reply. A failed job is dropped: the map just stays as it was. */
export function createMapQueue(retryMs = 60_000): { add: (job: () => Promise<void>) => void; idle: () => Promise<void> } {
  let work: Promise<void> = Promise.resolve();
  const run = async (job: () => Promise<void>): Promise<void> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await job();
      } catch (error) {
        if (!(error instanceof ReaderBusyError) || attempt === 2) {
          console.warn(`[map-reader] skipped: ${error instanceof Error ? error.name + ' ' + error.message.slice(0, 80) : 'unknown'}`);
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
    add(job) {
      // Better to miss a few than to grow without end if the reader is down.
      if (waiting >= 200) return;
      waiting += 1;
      work = work.then(() => run(job)).finally(() => {
        waiting -= 1;
      });
    },
    idle: () => work,
  };
}
