/** Pure state helpers for wall sorting, answer updates, and activity timestamps. */

import type { WallAnswer, WallPrompt, WallSort } from '../types';

export function parseWallSortParam(raw: string | null | undefined): WallSort {
  return raw === 'newest' ? 'newest' : 'activity';
}

export function hasNewerActivity(
  prompt: Pick<WallPrompt, 'createdAt'> & { lastActivityAt?: string | null },
): boolean {
  if (!prompt.lastActivityAt) {
    return false;
  }
  const activityMs = Date.parse(prompt.lastActivityAt);
  const createdMs = Date.parse(prompt.createdAt);
  return Number.isFinite(activityMs) && Number.isFinite(createdMs) && activityMs > createdMs;
}

function answersOf(prompt: WallPrompt): WallAnswer[] {
  return Array.isArray(prompt.answers) ? prompt.answers : [];
}

export function withAnswer(prompt: WallPrompt, answer: WallAnswer): WallPrompt {
  const answers = answersOf(prompt);
  if (answers.some((existing) => existing.id === answer.id)) {
    return prompt;
  }
  const answerCount = typeof prompt.answerCount === 'number' ? prompt.answerCount : answers.length;
  const currentActivityMs = Date.parse(prompt.lastActivityAt || prompt.createdAt);
  const answerCreatedMs = Date.parse(answer.createdAt);
  const nextLastActivityAt =
    Number.isFinite(answerCreatedMs) && (!Number.isFinite(currentActivityMs) || answerCreatedMs >= currentActivityMs)
      ? answer.createdAt
      : prompt.lastActivityAt || prompt.createdAt;

  return {
    ...prompt,
    lastActivityAt: nextLastActivityAt,
    answers: [...answers, answer],
    answerCount: answerCount + 1,
  };
}

export function applyPostedAnswer(
  prompts: WallPrompt[],
  promptId: number,
  answer: WallAnswer,
  sort: WallSort,
): WallPrompt[] {
  let updatedPrompt: WallPrompt | null = null;
  const mapped = prompts.map((prompt) => {
    if (prompt.id !== promptId) {
      return prompt;
    }
    updatedPrompt = withAnswer(prompt, answer);
    return updatedPrompt;
  });

  if (!updatedPrompt || sort !== 'activity') {
    return mapped;
  }

  return [updatedPrompt, ...mapped.filter((prompt) => prompt.id !== promptId)];
}
