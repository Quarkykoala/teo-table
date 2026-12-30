/** Saved Love Maps, their share links, and overlap with a visitor (spec 009). */

import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { buildRarityIndex, computeOverlap, type Overlap, type RarityIndex } from '../lovemap/matchingEngine.ts';
import { BROAD, extractNodes, type SpokenAnswer } from '../lovemap/nodeExtractor.ts';
import { MAP_QUESTIONS, MIN_MAP_NODES } from '../lovemap/questions.ts';
import { slug, type Category, type LoveNode, type Profile } from '../lovemap/types.ts';
import type { LoveMapView, OverlapResult, OverlapView } from '../types.ts';
import { isPlainObject, validatePost, type Result } from './validation.ts';

/** Broad concepts count as if this many more people had them, so they stay weak while the community is small. */
const BROAD_HEAD_START = 40;
const EARLIER_COUNTS = Object.fromEntries([...BROAD].map((label) => [slug(label), BROAD_HEAD_START]));

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const TOO_LITTLE_ERROR =
  'That wasn’t quite enough to draw a map. Say a little more about the things you love, and why.';

interface NodeRow {
  id: number;
  user_id: string;
  concept: string;
  label: string;
  category: Category;
  theme: string | null;
  quote: string;
  said: string | null;
}

const toNode = (row: NodeRow): LoveNode => ({
  id: row.concept,
  label: row.label,
  category: row.category,
  theme: row.theme ?? undefined,
  quote: row.quote,
});

/** Every live map. Small enough to read whole; the drop needs all of them for rarity anyway. */
export function loadProfiles(db: DatabaseSync): Map<string, Profile> {
  const rows = db
    .prepare(
      `SELECT n.* FROM love_nodes n JOIN users u ON u.id = n.user_id
        WHERE u.deleted_at IS NULL AND u.banned_at IS NULL ORDER BY n.id`,
    )
    .all() as unknown as NodeRow[];
  const profiles = new Map<string, Profile>();
  for (const row of rows) {
    const profile = profiles.get(row.user_id) ?? { id: row.user_id, nodes: [] };
    profile.nodes.push(toNode(row));
    profiles.set(row.user_id, profile);
  }
  return profiles;
}

export const rarityIndexFor = (profiles: Iterable<Profile>): RarityIndex =>
  buildRarityIndex([...profiles], EARLIER_COUNTS);

/** What one side may see: shared quotes and one mystery each. Concepts and labels stay behind. */
export function toOverlapView(overlap: Overlap): OverlapView {
  return {
    shared: overlap.shared
      .slice(0, 3)
      .map(({ mine, theirs }) => ({ mine: mine.quote, theirs: theirs.quote, category: mine.category })),
    myMystery: overlap.myMystery?.quote ?? null,
    theirMystery: overlap.theirMystery?.quote ?? null,
  };
}

/** Checks the answers like any other post, then turns them into nodes. */
export function nodesFromAnswers(raw: unknown): Result<LoveNode[]> {
  const list = isPlainObject(raw) ? raw.answers : null;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAP_QUESTIONS.length) {
    return { ok: false, error: `Send between 1 and ${MAP_QUESTIONS.length} answers.` };
  }
  const answers: SpokenAnswer[] = [];
  for (const item of list) {
    const parsed = validatePost(item, 'mapAnswer');
    if (!parsed.ok) {
      return parsed;
    }
    const question = MAP_QUESTIONS.find((entry) => isPlainObject(item) && entry.id === item.question);
    if (!question) {
      return { ok: false, error: 'Unknown question.' };
    }
    answers.push({ text: parsed.value.text, defaultCategory: question.category });
  }
  const nodes = extractNodes(answers);
  return nodes.length < MIN_MAP_NODES ? { ok: false, error: TOO_LITTLE_ERROR } : { ok: true, value: nodes };
}

export function saveLoveMap(db: DatabaseSync, userId: string, nodes: readonly LoveNode[], now: number): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO love_maps (user_id, created_at, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET updated_at = excluded.updated_at`,
    ).run(userId, now, now);
    db.prepare('DELETE FROM love_nodes WHERE user_id = ?').run(userId);
    const insert = db.prepare(
      'INSERT INTO love_nodes (user_id, concept, label, category, theme, quote, said) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const node of nodes) {
      insert.run(userId, node.id, node.label, node.category, node.theme ?? null, node.quote, node.said ?? null);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function getLoveMap(db: DatabaseSync, userId: string): LoveMapView | null {
  const map = db.prepare('SELECT share_token AS shareToken FROM love_maps WHERE user_id = ?').get(userId) as
    | { shareToken: string | null }
    | undefined;
  if (!map) {
    return null;
  }
  const rows = db.prepare('SELECT * FROM love_nodes WHERE user_id = ? ORDER BY id').all(userId) as unknown as NodeRow[];
  const index = rarityIndexFor(loadProfiles(db).values());
  const others = db.prepare(
    `SELECT COUNT(*) AS n FROM love_nodes n JOIN users u ON u.id = n.user_id
      WHERE n.concept = ? AND n.user_id <> ? AND u.banned_at IS NULL`,
  );
  return {
    shareToken: map.shareToken,
    nodes: rows.map((row) => ({
      id: Number(row.id),
      quote: row.quote,
      category: row.category,
      said: row.said,
      rarity: Math.round(index.weight(row.concept) * 100) / 100,
      others: Number((others.get(row.concept, userId) as { n: number }).n),
    })),
  };
}

export function countNodes(db: DatabaseSync, userId: string): number {
  return Number((db.prepare('SELECT COUNT(*) AS n FROM love_nodes WHERE user_id = ?').get(userId) as { n: number }).n);
}

export function removeLoveNode(db: DatabaseSync, userId: string, nodeId: number): 'removed' | 'missing' | 'too-few' {
  if (!db.prepare('SELECT 1 FROM love_nodes WHERE id = ? AND user_id = ?').get(nodeId, userId)) {
    return 'missing';
  }
  if (countNodes(db, userId) <= MIN_MAP_NODES) {
    return 'too-few';
  }
  db.prepare('DELETE FROM love_nodes WHERE id = ? AND user_id = ?').run(nodeId, userId);
  return 'removed';
}

/** Deletes the map, its link and any saved seat. Runs inside the caller's transaction when there is one. */
export function forgetLoveMap(db: DatabaseSync, userId: string): void {
  for (const table of ['drop_seats', 'love_nodes', 'love_maps']) {
    db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
  }
}

/** Turning the link off and on again makes a new one, so the old link never comes back to life. */
export function setShareLink(db: DatabaseSync, userId: string, on: boolean): string | null {
  if (!on) {
    db.prepare('UPDATE love_maps SET share_token = NULL WHERE user_id = ?').run(userId);
    return null;
  }
  db.prepare('UPDATE love_maps SET share_token = COALESCE(share_token, ?) WHERE user_id = ?').run(
    randomBytes(16).toString('base64url'),
    userId,
  );
  const row = db.prepare('SELECT share_token AS token FROM love_maps WHERE user_id = ?').get(userId) as
    | { token: string }
    | undefined;
  return row?.token ?? null;
}

export function findSharedMap(db: DatabaseSync, token: unknown): { userId: string; name: string | null } | null {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT m.user_id AS userId, u.display_name AS name FROM love_maps m JOIN users u ON u.id = m.user_id
        WHERE m.share_token = ? AND u.deleted_at IS NULL AND u.banned_at IS NULL`,
    )
    .get(token) as { userId: string; name: string | null } | undefined;
  return row ?? null;
}

/** Lays a visitor's nodes over a shared map. Stores nothing. */
export function overlapWithShared(db: DatabaseSync, ownerId: string, visitor: readonly LoveNode[]): OverlapResult {
  const profiles = loadProfiles(db);
  const owner = profiles.get(ownerId) ?? { id: ownerId, nodes: [] };
  const overlap = computeOverlap({ id: 'visitor', nodes: [...visitor] }, owner, rarityIndexFor(profiles.values()));
  return { ...toOverlapView(overlap), score: overlap.score };
}

export function nodesOf(db: DatabaseSync, userId: string): LoveNode[] {
  return (db.prepare('SELECT * FROM love_nodes WHERE user_id = ? ORDER BY id').all(userId) as unknown as NodeRow[]).map(
    toNode,
  );
}

export function exportLoveMap(db: DatabaseSync, userId: string): Record<string, unknown> | null {
  const map = db.prepare('SELECT * FROM love_maps WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!map) {
    return null;
  }
  const seat = db.prepare('SELECT drop_at AS dropAt FROM drop_seats WHERE user_id = ?').get(userId) as
    | { dropAt: number }
    | undefined;
  return {
    createdAt: new Date(Number(map.created_at)).toISOString(),
    updatedAt: new Date(Number(map.updated_at)).toISOString(),
    shareLinkOn: map.share_token !== null,
    seatSavedFor: seat ? new Date(Number(seat.dropAt)).toISOString() : null,
    things: (
      db.prepare('SELECT * FROM love_nodes WHERE user_id = ? ORDER BY id').all(userId) as unknown as NodeRow[]
    ).map((row) => ({
      quote: row.quote,
      sentence: row.said,
      category: row.category,
      matchedAs: row.label,
      theme: row.theme,
    })),
  };
}
