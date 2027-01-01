/** Rarity-weighted overlap and the nightly pairing. Pure: the caller owns storage and time. */

import type { LoveNode, Profile } from './types.ts';

/** Two nodes from the same family ("vintage cameras", "street photography") count, but far less. */
const NEAR_FACTOR = 0.35;

/** What a decision model found two things to have in common, from 0 to 2 (spec 010). */
export const NEAR = 0.9;
export const SAME = 1.5;
export interface Meaning {
  /** Null when these two were never compared. The word list decides then. */
  score: (a: LoveNode, b: LoveNode) => number | null;
  /** How many people have this, in whatever words, counting the one who said it. */
  holders: (node: LoveNode) => number;
}

export interface RarityIndex {
  /** Real profiles only. Earlier counts affect the matching weight, never this count. */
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
  const earlier = new Map(Object.entries(earlierCounts));
  const counts = new Map<string, number>();
  for (const profile of new Map(profiles.map((p) => [p.id, p])).values()) {
    for (const id of new Set(profile.nodes.map((node) => node.id))) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const usersWith = (id: string) => counts.get(id) ?? 0;
  return { usersWith, weight: (id) => rarityWeight(usersWith(id) + (earlier.get(id) ?? 0)) };
}

function rarest(nodes: readonly LoveNode[], used: ReadonlySet<string>, index: RarityIndex): LoveNode | null {
  let best: LoveNode | null = null;
  for (const node of nodes) {
    if (!used.has(node.id) && (!best || index.weight(node.id) > index.weight(best.id))) best = node;
  }
  return best;
}

type Closeness = 'same' | 'near' | null;

function closeness(mine: LoveNode, theirs: LoveNode, meaning?: Meaning): Closeness {
  const score = meaning?.score(mine, theirs) ?? null;
  if (score !== null) return score >= SAME ? 'same' : score >= NEAR ? 'near' : null;
  if (mine.id === theirs.id) return 'same';
  return mine.theme && mine.theme === theirs.theme ? 'near' : null;
}

export function computeOverlap(me: Profile, them: Profile, index: RarityIndex, meaning?: Meaning): Overlap {
  const shared: Anchor[] = [];
  const mineUsed = new Set<string>();
  const theirsUsed = new Set<string>();
  // As rare as the more common of the two, however people put it.
  const rarity = (mine: LoveNode, theirs: LoveNode): number =>
    Math.min(
      index.weight(mine.id),
      index.weight(theirs.id),
      meaning ? rarityWeight(Math.max(meaning.holders(mine), meaning.holders(theirs))) : Infinity,
    );
  const found = me.nodes
    .flatMap((mine) => them.nodes.map((theirs) => ({ mine, theirs, how: closeness(mine, theirs, meaning) })))
    .filter(({ how }) => how !== null)
    .map(({ mine, theirs, how }) => ({
      mine,
      theirs,
      exact: how === 'same',
      weight: (how === 'same' ? 1 : NEAR_FACTOR) * rarity(mine, theirs),
    }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.weight - a.weight);
  for (const anchor of found) {
    if (mineUsed.has(anchor.mine.id) || theirsUsed.has(anchor.theirs.id)) continue;
    shared.push(anchor);
    mineUsed.add(anchor.mine.id);
    theirsUsed.add(anchor.theirs.id);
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
export function pairDrop(pool: readonly Profile[], index: RarityIndex, rules: PairRules = {}, meaning?: Meaning): DropResult {
  const candidates: (DropResult['pairs'][number] & { again: number })[] = [];
  pool.forEach((a, i) => {
    for (const b of pool.slice(i + 1)) {
      if (rules.allowed && !rules.allowed(a.id, b.id)) continue;
      const { raw } = computeOverlap(a, b, index, meaning);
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
