/**
 * Non-destructive merging for silent wall refreshes.
 * Keeps older paginated prompts mounted so open answer composers are never lost.
 */

import type { WallPage, WallPrompt, WallSort } from '../types';

function activityTimestamp(prompt: WallPrompt): number {
  const parsed = Date.parse(prompt.lastActivityAt || prompt.createdAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Returns true if `candidate` ranks strictly older than `boundary` under `sort`.
 */
function isStrictlyOlder(candidate: WallPrompt, boundary: WallPrompt, sort: WallSort): boolean {
  if (sort === 'activity') {
    const candidateMs = activityTimestamp(candidate);
    const boundaryMs = activityTimestamp(boundary);
    if (candidateMs !== boundaryMs) {
      return candidateMs < boundaryMs;
    }
  }
  return candidate.id < boundary.id;
}

function oldestIn(prompts: WallPrompt[], sort: WallSort): WallPrompt {
  let oldest = prompts[0];
  for (let i = 1; i < prompts.length; i++) {
    if (isStrictlyOlder(prompts[i], oldest, sort)) {
      oldest = prompts[i];
    }
  }
  return oldest;
}

/**
 * Merges a freshly fetched top page of prompts into the currently loaded list.
 *
 * Everything in `incoming` replaces the top window (picking up new prompts,
 * updated display names, new answers, and removals of hidden items within that
 * window), while any previously paginated prompts strictly older than the
 * oldest incoming prompt in the active sort order are preserved in order.
 */
export function mergeWallPrompts(
  existing: WallPrompt[],
  incoming: WallPrompt[],
  sort: WallSort = 'newest',
): WallPrompt[] {
  if (existing.length === 0 || incoming.length === 0) {
    return incoming;
  }

  const boundary = oldestIn(incoming, sort);
  const incomingIds = new Set<number>(incoming.map((prompt) => prompt.id));

  const older = existing.filter(
    (prompt) => !incomingIds.has(prompt.id) && isStrictlyOlder(prompt, boundary, sort),
  );

  return [...incoming, ...older];
}

/**
 * Computes the `nextBefore` pagination cursor after a silent top-page merge.
 * Preserves the existing pagination cursor whenever older prompts are already
 * loaded so "Show older posts" never resets back to page 2.
 */
export function mergeNextBefore(
  existing: WallPrompt[],
  incomingPage: WallPage,
  previousNextBefore: number | null,
  sort: WallSort = 'newest',
): number | null {
  if (existing.length === 0 || incomingPage.prompts.length === 0) {
    return incomingPage.nextBefore;
  }

  const boundary = oldestIn(incomingPage.prompts, sort);
  const hasOlderPaginated = existing.some((prompt) => isStrictlyOlder(prompt, boundary, sort));
  if (hasOlderPaginated) {
    return previousNextBefore;
  }

  if (previousNextBefore === null || incomingPage.nextBefore === null) {
    return null;
  }

  return Math.min(previousNextBefore, incomingPage.nextBefore);
}

/**
 * Computes the opaque `nextCursor` pagination token after a silent top-page merge.
 * Preserves the existing cursor whenever older prompts are already loaded so
 * "Show older posts" never resets back to page 2.
 */
export function mergeNextCursor(
  existing: WallPrompt[],
  incomingPage: WallPage,
  previousNextCursor: string | null,
  sort: WallSort = 'activity',
): string | null {
  if (existing.length === 0 || incomingPage.prompts.length === 0) {
    return incomingPage.nextCursor;
  }

  const boundary = oldestIn(incomingPage.prompts, sort);
  const hasOlderPaginated = existing.some((prompt) => isStrictlyOlder(prompt, boundary, sort));
  if (hasOlderPaginated) {
    return previousNextCursor;
  }

  return incomingPage.nextCursor;
}
