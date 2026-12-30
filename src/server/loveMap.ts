/** Saved Identity Maps, their share links, and overlap with a visitor (spec 009). */

import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { buildRarityIndex, computeOverlap, type Overlap, type RarityIndex } from '../lovemap/matchingEngine.ts';
import { BROAD, extractNodes, type SpokenAnswer } from '../lovemap/nodeExtractor.ts';
import { linkNodes } from '../lovemap/layout.ts';
import {
  GROW_EVERY_MS,
  GROW_NODES,
  GROW_QUESTIONS,
  MAP_QUESTIONS,
  MAX_MAP_NODES,
  MIN_MAP_NODES,
  type MapQuestion,
} from '../lovemap/questions.ts';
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
  created_at: number | null;
  mentions: number;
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

function readAnswer(item: unknown, questions: readonly MapQuestion[]): Result<SpokenAnswer & { question: string }> {
  const parsed = validatePost(item, 'mapAnswer');
  if (!parsed.ok) {
    return parsed;
  }
  const question = questions.find((entry) => isPlainObject(item) && entry.id === item.question);
  return question
    ? { ok: true, value: { text: parsed.value.text, defaultCategory: question.category, question: question.id } }
    : { ok: false, error: 'Unknown question.' };
}

/** Checks the answers like any other post, then turns them into nodes. */
export function nodesFromAnswers(raw: unknown): Result<LoveNode[]> {
  const list = isPlainObject(raw) ? raw.answers : null;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAP_QUESTIONS.length) {
    return { ok: false, error: `Send between 1 and ${MAP_QUESTIONS.length} answers.` };
  }
  const answers: SpokenAnswer[] = [];
  for (const item of list) {
    const answer = readAnswer(item, MAP_QUESTIONS);
    if (!answer.ok) {
      return answer;
    }
    answers.push(answer.value);
  }
  const nodes = extractNodes(answers);
  return nodes.length < MIN_MAP_NODES ? { ok: false, error: TOO_LITTLE_ERROR } : { ok: true, value: nodes };
}

const INSERT_NODE = `INSERT INTO love_nodes (user_id, concept, label, category, theme, quote, said, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

/** Replaces the whole map. `asked` is which questions it was made from, so growing starts with new ones. */
export function saveLoveMap(
  db: DatabaseSync,
  userId: string,
  nodes: readonly LoveNode[],
  now: number,
  asked: readonly string[] = [],
): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO love_maps (user_id, created_at, updated_at, asked) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET updated_at = excluded.updated_at, asked = excluded.asked`,
    ).run(userId, now, now, JSON.stringify(asked));
    db.prepare('DELETE FROM love_nodes WHERE user_id = ?').run(userId);
    const insert = db.prepare(INSERT_NODE);
    for (const node of nodes) {
      insert.run(userId, node.id, node.label, node.category, node.theme ?? null, node.quote, node.said ?? null, now);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Never answered first, then the ones answered longest ago. */
function nextQuestions(asked: string): string[] {
  const done = JSON.parse(asked) as string[];
  return GROW_QUESTIONS.map((question) => question.id).sort((a, b) => done.lastIndexOf(a) - done.lastIndexOf(b));
}

export type GrowOutcome =
  | { ok: true; added: number[]; returned: number[] }
  | { ok: false; status: 400 | 404 | 409; error: string };

/** Adds what one answer brings up. Something already on the map is not repeated: it counts as coming up again. */
export function growLoveMap(db: DatabaseSync, userId: string, raw: unknown, now: number): GrowOutcome {
  const map = db.prepare('SELECT asked, updated_at AS updatedAt FROM love_maps WHERE user_id = ?').get(userId) as
    | { asked: string; updatedAt: number }
    | undefined;
  if (!map) {
    return { ok: false, status: 404, error: 'Make your map first.' };
  }
  if (now < Number(map.updatedAt) + GROW_EVERY_MS) {
    return { ok: false, status: 409, error: 'Your next question isn’t open yet.' };
  }
  const room = MAX_MAP_NODES - countNodes(db, userId);
  if (room <= 0) {
    return { ok: false, status: 409, error: 'Your map is full. Take something off it to make room.' };
  }
  const answer = readAnswer(raw, GROW_QUESTIONS);
  if (!answer.ok) {
    return { ok: false, status: 400, error: answer.error };
  }
  const found = extractNodes([answer.value], { min: 2, max: GROW_NODES });
  if (found.length === 0) {
    return { ok: false, status: 400, error: 'That wasn’t quite enough to add anything. Say a little more, and why.' };
  }
  const added: number[] = [];
  const returned: number[] = [];
  const known = db.prepare('SELECT id FROM love_nodes WHERE user_id = ? AND concept = ?');
  const again = db.prepare('UPDATE love_nodes SET mentions = mentions + 1 WHERE id = ?');
  const insert = db.prepare(INSERT_NODE);
  const asked = (JSON.parse(map.asked) as string[]).filter((id) => id !== answer.value.question);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const node of found) {
      const existing = known.get(userId, node.id) as { id: number } | undefined;
      if (existing) {
        again.run(existing.id);
        returned.push(Number(existing.id));
      } else if (added.length < room) {
        const { lastInsertRowid } = insert.run(
          userId, node.id, node.label, node.category, node.theme ?? null, node.quote, node.said ?? null, now,
        );
        added.push(Number(lastInsertRowid));
      }
    }
    db.prepare('UPDATE love_maps SET updated_at = ?, asked = ? WHERE user_id = ?').run(
      now,
      JSON.stringify([...asked, answer.value.question]),
      userId,
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true, added, returned };
}

export function getLoveMap(db: DatabaseSync, userId: string, now: number): LoveMapView | null {
  const map = db
    .prepare('SELECT share_token AS shareToken, asked, updated_at AS updatedAt FROM love_maps WHERE user_id = ?')
    .get(userId) as { shareToken: string | null; asked: string; updatedAt: number } | undefined;
  if (!map) {
    return null;
  }
  const rows = db.prepare('SELECT * FROM love_nodes WHERE user_id = ? ORDER BY id').all(userId) as unknown as NodeRow[];
  const index = rarityIndexFor(loadProfiles(db).values());
  const others = db.prepare(
    `SELECT COUNT(*) AS n FROM love_nodes n JOIN users u ON u.id = n.user_id
      WHERE n.concept = ? AND n.user_id <> ? AND u.banned_at IS NULL`,
  );
  const opensAt = Number(map.updatedAt) + GROW_EVERY_MS;
  return {
    shareToken: map.shareToken,
    links: linkNodes(rows.map((row) => ({ id: Number(row.id), category: row.category, theme: row.theme }))),
    growth: {
      questions: nextQuestions(map.asked),
      opensAt: opensAt > now ? opensAt : null,
      full: rows.length >= MAX_MAP_NODES,
    },
    nodes: rows.map((row) => ({
      id: Number(row.id),
      quote: row.quote,
      category: row.category,
      said: row.said,
      rarity: Math.round(index.weight(row.concept) * 100) / 100,
      others: Number((others.get(row.concept, userId) as { n: number }).n),
      addedAt: row.created_at === null ? null : Number(row.created_at),
      mentions: Number(row.mentions),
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
    questionsAnswered: JSON.parse(String(map.asked)),
    seatSavedFor: seat ? new Date(Number(seat.dropAt)).toISOString() : null,
    things: (
      db.prepare('SELECT * FROM love_nodes WHERE user_id = ? ORDER BY id').all(userId) as unknown as NodeRow[]
    ).map((row) => ({
      quote: row.quote,
      sentence: row.said,
      category: row.category,
      matchedAs: row.label,
      theme: row.theme,
      addedAt: row.created_at === null ? null : new Date(Number(row.created_at)).toISOString(),
      timesMentioned: Number(row.mentions),
    })),
  };
}
