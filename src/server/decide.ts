/**
 * Asking a decision model (spec 010). It scores and chooses among what we give it; it has no way to write text.
 * Every caller must have an answer of its own for when this is off, slow or down.
 */

export type Question =
  | { type: 'score'; instructions: string; criteria: string[] }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> };
export type Reply = Record<string, { score?: number; choice?: string; probabilities?: Record<string, number> }>;
export type Decide = (input: string, questions: Record<string, Question>, timeoutMs: number) => Promise<Reply>;

/** While someone waits, and when nobody does. */
export const WAITING_MS = 4_000;
export const BACKGROUND_MS = 20_000;

export class ReaderBusyError extends Error {}

export interface DecisionModel {
  model: string;
  /** Only this company's own servers may answer. */
  provider: string;
}
export const GEMINI: DecisionModel = { model: 'google/gemini-decision-2', provider: 'google-vertex' };

/**
 * Gemini Decision 2 through OpenRouter. Only Google's own servers may answer, and only while they do not
 * collect what is sent. Errors never carry what was sent. `spent` hears what each request cost, in dollars.
 */
export function openRouterDecide(
  apiKey: string,
  { model, provider }: DecisionModel = GEMINI,
  spent: (dollars: number) => void = () => {},
): Decide {
  return async (state, questions, timeoutMs) => {
    const response = await fetch('https://openrouter.ai/api/alpha/decisions', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, state, questions, provider: { only: [provider], data_collection: 'deny' } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const message = `OpenRouter answered ${response.status}`;
      throw response.status === 429 || response.status >= 500 ? new ReaderBusyError(message) : new Error(message);
    }
    const { answers, usage } = (await response.json()) as { answers?: Reply; usage?: { cost?: number } };
    if (!answers) throw new Error('OpenRouter sent no answers');
    spent(usage?.cost ?? 0);
    return answers;
  };
}

/** Each part of the app gets its own, so none can use a model that was switched on for another. Null is off. */
export interface Decisions {
  /** What members say yes to together: their map, matching by meaning and suggested questions. */
  learning: Decide | null;
  wallReview: Decide | null;
  tableScore: Decide | null;
}

/**
 * A key alone turns on nothing. `MEMBER_LEARNING=on` offers members the choice, and only those who say yes are read.
 * The wall review and the table score read people who were never asked, so they work on a developer's machine only:
 * using them for real members needs their operator's yes and a privacy page that says so, and a change to this code.
 */
export function createDecisionsFromEnv(env: NodeJS.ProcessEnv, production: boolean): Decisions {
  const key = env.OPENROUTER_API_KEY?.trim();
  const decide = key ? openRouterDecide(key) : null;
  const local = production ? [] : (env.DECISION_FEATURES ?? '').split(',').map((name) => name.trim());
  return {
    learning: env.MEMBER_LEARNING?.trim() === 'on' ? decide : null,
    wallReview: local.includes('wall-review') ? decide : null,
    tableScore: local.includes('table-score') ? decide : null,
  };
}
