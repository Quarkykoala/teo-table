/**
 * Non-destructive merging for silent wall refreshes.
 * Keeps older paginated prompts mounted so open answer composers are never lost.
 */

import type { WallPage, WallPrompt } from '../types';

/**
 * Merges a freshly fetched top page of prompts into the currently loaded list.
 *
 * Prompts are ordered newest-first by monotonically increasing integer `id`.
 * Everything in `incoming` replaces the top window (picking up new prompts,
 * updated display names, new answers, and removals of hidden items within that
 * window), while any previously paginated prompts strictly older than the
 * oldest incoming prompt are preserved in order.
 */
export function mergeWallPrompts(existing: WallPrompt[], incoming: WallPrompt[]): WallPrompt[] {
  if (existing.length === 0 || incoming.length === 0) {
    return incoming;
  }

  let minIncomingId = incoming[0].id;
  const incomingIds = new Set<number>();
  for (const prompt of incoming) {
    incomingIds.add(prompt.id);
    if (prompt.id < minIncomingId) {
      minIncomingId = prompt.id;
    }
  }

  const older = existing.filter(
    (prompt) => prompt.id < minIncomingId && !incomingIds.has(prompt.id),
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
): number | null {
  if (existing.length === 0 || incomingPage.prompts.length === 0) {
    return incomingPage.nextBefore;
  }

  let minIncomingId = incomingPage.prompts[0].id;
  for (const prompt of incomingPage.prompts) {
    if (prompt.id < minIncomingId) {
      minIncomingId = prompt.id;
    }
  }

  const hasOlderPaginated = existing.some((prompt) => prompt.id < minIncomingId);
  if (hasOlderPaginated) {
    return previousNextBefore;
  }

  if (previousNextBefore === null || incomingPage.nextBefore === null) {
    return null;
  }

  return Math.min(previousNextBefore, incomingPage.nextBefore);
}
