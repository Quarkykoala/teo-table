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

/** What may be switched on besides map reading, each by name in DECISION_FEATURES. */
const FEATURES = ['matching', 'wall-review', 'wall-order', 'table-score'] as const;
export type DecisionFeature = (typeof FEATURES)[number];
export interface Decisions {
  decide: Decide;
  features: ReadonlySet<DecisionFeature>;
}

/**
 * Null unless there is a key and at least one named feature. Never on in production: turning one on for real
 * members needs their operator's yes and a privacy page that says so, which means changing this line with it.
 */
export function createDecisionsFromEnv(env: NodeJS.ProcessEnv, production: boolean): Decisions | null {
  const key = env.OPENROUTER_API_KEY?.trim();
  const wanted = (env.DECISION_FEATURES ?? '').split(',').map((name) => name.trim());
  const features = new Set(FEATURES.filter((name) => wanted.includes(name)));
  return production || !key || features.size === 0 ? null : { decide: openRouterDecide(key), features };
}
