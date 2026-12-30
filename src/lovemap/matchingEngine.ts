/** Rarity-weighted overlap and the nightly pairing. Pure: the caller owns storage and time. */

import type { LoveNode, Profile } from './types.ts';

/** Two nodes from the same family ("vintage cameras", "street photography") count, but far less. */
const NEAR_FACTOR = 0.35;

export interface RarityIndex {
  usersWith: (id: string) => number;
  weight: (id: string) => number;
}

export interface Anchor {
  mine: LoveNode;
  theirs: LoveNode;
  exact: boolean;
  weight: number;
}

export interface Overlap {
  /** Every shared node, rarest first. The first three are the anchors people see. */
  shared: Anchor[];
  /** Sum of shared weights. Used for ranking. */
  raw: number;
  /** 0–100 for display. */
  score: number;
  myMystery: LoveNode | null;
  theirMystery: LoveNode | null;
}

/** weight(node) = 1 / ln(1 + usersWithNode). A node nobody holds yet is treated as held by one person. */
export const rarityWeight = (usersWithNode: number): number => 1 / Math.log(1 + Math.max(1, usersWithNode));

/**
 * @param earlierCounts holders outside `profiles`, e.g. past members. Without a wider
 * community, "coffee" held by 8 of 13 people would still weigh a misleading 0.46.
 */
export function buildRarityIndex(
  profiles: readonly Profile[],
  earlierCounts: Readonly<Record<string, number>> = {},
): RarityIndex {
  const counts = new Map(Object.entries(earlierCounts));
  for (const profile of new Map(profiles.map((p) => [p.id, p])).values()) {
    for (const id of new Set(profile.nodes.map((node) => node.id))) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const usersWith = (id: string) => counts.get(id) ?? 0;
  return { usersWith, weight: (id) => rarityWeight(usersWith(id)) };
}

function rarest(nodes: readonly LoveNode[], used: ReadonlySet<string>, index: RarityIndex): LoveNode | null {
  let best: LoveNode | null = null;
  for (const node of nodes) {
    if (!used.has(node.id) && (!best || index.weight(node.id) > index.weight(best.id))) best = node;
  }
  return best;
}

export function computeOverlap(me: Profile, them: Profile, index: RarityIndex): Overlap {
  const shared: Anchor[] = [];
  const mineUsed = new Set<string>();
  const theirsUsed = new Set<string>();
  const claim = (mine: LoveNode, theirs: LoveNode, exact: boolean, weight: number) => {
    shared.push({ mine, theirs, exact, weight });
    mineUsed.add(mine.id);
    theirsUsed.add(theirs.id);
  };

  for (const mine of me.nodes) {
    const theirs = them.nodes.find((node) => node.id === mine.id);
    if (theirs && !mineUsed.has(mine.id)) claim(mine, theirs, true, index.weight(mine.id));
  }
  const near = me.nodes
    .flatMap((mine) => them.nodes.map((theirs) => ({ mine, theirs })))
    .filter(({ mine, theirs }) => mine.theme && mine.theme === theirs.theme && mine.id !== theirs.id)
    .map((pair) => ({
      ...pair,
      weight: NEAR_FACTOR * Math.min(index.weight(pair.mine.id), index.weight(pair.theirs.id)),
    }))
    .sort((a, b) => b.weight - a.weight);
  for (const { mine, theirs, weight } of near) {
    if (!mineUsed.has(mine.id) && !theirsUsed.has(theirs.id)) claim(mine, theirs, false, weight);
  }

  shared.sort((a, b) => b.weight - a.weight);
  const raw = shared.reduce((sum, anchor) => sum + anchor.weight, 0);
  return {
    shared,
    raw,
    // Saturating, so more overlap always scores higher but never passes 100.
    score: Math.round(100 * (1 - Math.exp(-raw / 2))),
    myMystery: rarest(me.nodes, mineUsed, index),
    theirMystery: rarest(them.nodes, theirsUsed, index),
  };
}

export interface DropResult {
  pairs: { a: Profile; b: Profile; raw: number }[];
  unpaired: Profile[];
}

export interface PairRules {
  /** False when these two must never sit together. */
  allowed?: (a: string, b: string) => boolean;
  /** True when these two already met. They are only paired again once nobody new is left. */
  met?: (a: string, b: string) => boolean;
}

/** Greedy pairing: new pairs before old ones, strongest overlap first, each person seated once, never with zero overlap. */
export function pairDrop(pool: readonly Profile[], index: RarityIndex, rules: PairRules = {}): DropResult {
  const candidates: (DropResult['pairs'][number] & { again: number })[] = [];
  pool.forEach((a, i) => {
    for (const b of pool.slice(i + 1)) {
      if (rules.allowed && !rules.allowed(a.id, b.id)) continue;
      const { raw } = computeOverlap(a, b, index);
      if (raw > 0) candidates.push({ a, b, raw, again: Number(rules.met?.(a.id, b.id) ?? false) });
    }
  });
  candidates.sort(
    (x, y) => x.again - y.again || y.raw - x.raw || `${x.a.id}${x.b.id}`.localeCompare(`${y.a.id}${y.b.id}`),
  );
  const seated = new Set<string>();
  const pairs: DropResult['pairs'] = candidates.filter(({ a, b }) => {
    if (seated.has(a.id) || seated.has(b.id)) return false;
    seated.add(a.id).add(b.id);
    return true;
  });
  return { pairs, unpaired: pool.filter((profile) => !seated.has(profile.id)) };
}
