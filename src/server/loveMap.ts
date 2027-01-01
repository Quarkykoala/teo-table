/** Saved Identity Maps, their share links, and overlap with a visitor (spec 009). */

import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { buildRarityIndex, computeOverlap, type Meaning, type Overlap, type RarityIndex } from '../lovemap/matchingEngine.ts';
import { BROAD, extractNodes, postNodes, repairQuotes, type SpokenAnswer } from '../lovemap/nodeExtractor.ts';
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
import { READING_VERSION } from '../legal.ts';
import { slug, type Category, type LoveNode, type Profile } from '../lovemap/types.ts';
import type { Known, MapReader, Thought } from './mapReader.ts';
import { calendarDay, nextMidnight } from './dropSchedule.ts';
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
  wall_answer_id: number | null;
  wall_prompt_id: number | null;
  subjects: string | null;
}

const toNode = (row: NodeRow): LoveNode => ({
  id: row.concept,
  label: row.label,
  category: row.category,
  theme: row.theme ?? undefined,
  quote: row.quote,
  row: Number(row.id),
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

/** Checks the answers like any other post. */
export function readAnswers(raw: unknown): Result<Array<SpokenAnswer & { question: string }>> {
  const list = isPlainObject(raw) ? raw.answers : null;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAP_QUESTIONS.length) {
    return { ok: false, error: `Send between 1 and ${MAP_QUESTIONS.length} answers.` };
  }
  const answers: Array<SpokenAnswer & { question: string }> = [];
  for (const item of list) {
    const answer = readAnswer(item, MAP_QUESTIONS);
    if (!answer.ok) {
      return answer;
    }
    answers.push(answer.value);
  }
  return { ok: true, value: answers };
}

/** Turns answers into nodes with the word list alone. */
export function nodesFromAnswers(raw: unknown): Result<LoveNode[]> {
  const answers = readAnswers(raw);
  if (!answers.ok) {
    return answers;
  }
  const nodes = extractNodes(answers.value);
  return nodes.length < MIN_MAP_NODES ? { ok: false, error: TOO_LITTLE_ERROR } : { ok: true, value: nodes };
}

const INSERT_NODE = `INSERT INTO love_nodes (user_id, concept, label, category, theme, quote, said, created_at, wall_answer_id, wall_prompt_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Replaces the whole map, then adds what the member has posted on the wall under their name. `asked` is which questions it was made from, so growing starts with new ones. */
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
       ON CONFLICT(user_id) DO UPDATE SET updated_at = excluded.updated_at, asked = excluded.asked, next_question = NULL`,
    ).run(userId, now, now, JSON.stringify(asked));
    db.prepare('DELETE FROM love_nodes WHERE user_id = ?').run(userId);
    const insert = db.prepare(INSERT_NODE);
    for (const node of nodes) {
      insert.run(userId, node.id, node.label, node.category, node.theme ?? null, node.quote, node.said ?? null, now, null, null);
    }
    addEarlierPosts(db, userId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Start with the reader's pick if available. Rotate even when the member hasn't answered. */
function nextQuestions(asked: string, chosen: string | null, daysOpen: number): string[] {
  const done = JSON.parse(asked) as string[];
  const place = (id: string): number => (id === chosen && !done.includes(id) ? -2 : done.lastIndexOf(id));
  const ordered = GROW_QUESTIONS.map((question) => question.id).sort((a, b) => place(a) - place(b));
  const unseen = ordered.filter((id) => !done.includes(id)).length;
  // When fewer than two are left, bring back older questions but keep the last answer at the back.
  const count = unseen > 1 ? unseen : ordered.length - 1;
  const start = daysOpen % count;
  return [...ordered.slice(start, count), ...ordered.slice(0, start), ...ordered.slice(count)];
}

export type GrowOutcome =
  | { ok: true; added: number[]; returned: number[] }
  | { ok: false; status: 400 | 404 | 409; error: string };

type GrowCheck =
  | { ok: true; answer: SpokenAnswer & { question: string }; room: number; asked: string }
  | Extract<GrowOutcome, { ok: false }>;

/** Whether this answer may be added now. */
export function checkGrowth(db: DatabaseSync, userId: string, raw: unknown, now: number): GrowCheck {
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
  return { ok: true, answer: answer.value, room, asked: map.asked };
}

/**
 * Puts thoughts on a map. Something already there is not repeated: it counts as coming up again.
 * Runs inside the caller's transaction.
 */
function addThoughts(
  db: DatabaseSync,
  userId: string,
  thoughts: readonly Thought[],
  { room, now, wallAnswerId = null, wallPromptId = null }: { room: number; now: number; wallAnswerId?: number | null; wallPromptId?: number | null },
): { added: number[]; returned: number[] } {
  const added: number[] = [];
  const returned: number[] = [];
  const known = db.prepare('SELECT id FROM love_nodes WHERE user_id = ? AND (id = ? OR concept = ?) ORDER BY id = ? DESC');
  const again = db.prepare('UPDATE love_nodes SET mentions = mentions + 1 WHERE id = ?');
  const insert = db.prepare(INSERT_NODE);
  const link = db.prepare(
    `INSERT OR IGNORE INTO love_links (earlier_id, later_id)
     SELECT id, ? FROM love_nodes WHERE id = ? AND user_id = ?`,
  );
  for (const { node, same, links } of thoughts) {
    const existing = known.get(userId, same, node.id, same) as { id: number } | undefined;
    if (existing) {
      const id = Number(existing.id);
      // Two quotes from one answer count once.
      if (!returned.includes(id) && !added.includes(id)) {
        again.run(id);
        returned.push(id);
      }
    } else if (added.length < room) {
      const { lastInsertRowid } = insert.run(
        userId, node.id, node.label, node.category, node.theme ?? null, node.quote, node.said ?? null, now, wallAnswerId, wallPromptId,
      );
      const id = Number(lastInsertRowid);
      added.push(id);
      for (const other of links) link.run(id, other, userId);
    }
  }
  return { added, returned };
}

/** Adds what one answer brings up: the reader's thoughts when there are any, else what the word list finds. */
export function growLoveMap(
  db: DatabaseSync,
  userId: string,
  raw: unknown,
  now: number,
  read: readonly Thought[] = [],
): GrowOutcome {
  const check = checkGrowth(db, userId, raw, now);
  if (!check.ok) {
    return check;
  }
  const { answer, room } = check;
  const thoughts = read.length
    ? read
    : extractNodes([answer], { min: 2, max: GROW_NODES }).map((node): Thought => ({ node, same: null, links: [] }));
  if (thoughts.length === 0) {
    return { ok: false, status: 400, error: 'That wasn’t quite enough to add anything. Say a little more, and why.' };
  }
  const asked = (JSON.parse(check.asked) as string[]).filter((id) => id !== answer.question);
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = addThoughts(db, userId, thoughts, { room, now });
    db.prepare('UPDATE love_maps SET updated_at = ?, asked = ? WHERE user_id = ?').run(
      now,
      JSON.stringify([...asked, answer.question]),
      userId,
    );
    db.exec('COMMIT');
    return { ok: true, ...result };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// ---------- the wall: what a member posts there under their name, with the word list alone ----------

interface WallPost {
  kind: 'answer' | 'prompt';
  id: number;
  userId: string;
  text: string;
  at: number;
}

const POSTS = `SELECT * FROM (
    SELECT 'answer' AS kind, id, user_id AS userId, text, created_at AS at, anonymous, off_map FROM answers
    UNION ALL
    SELECT 'prompt', id, user_id, text, created_at, anonymous, off_map FROM prompts
  ) p
  WHERE anonymous = 0 AND off_map = 0
    AND EXISTS (SELECT 1 FROM love_maps m WHERE m.user_id = p.userId)
    AND (SELECT COUNT(*) FROM reports r WHERE r.item_type = p.kind AND r.item_id = p.id) < 3`;

/** Runs inside the caller's transaction. */
function addPost(db: DatabaseSync, post: WallPost): void {
  const { userId } = post;
  const known = db.prepare('SELECT quote FROM love_nodes WHERE user_id = ? AND concept = ?');
  const thoughts = postNodes(post.text, post.kind).map((node): Thought => {
    const other = BROAD.has(node.label) ? (known.get(userId, node.id) as { quote: string } | undefined) : undefined;
    // Two different things said about films are two things, not one said twice.
    const own = other && other.quote !== node.quote ? { ...node, id: slug(node.quote), label: node.quote.toLowerCase() } : node;
    return { node: own, same: null, links: [] };
  });
  addThoughts(db, userId, thoughts, {
    room: MAX_MAP_NODES - countNodes(db, userId),
    now: Number(post.at),
    wallAnswerId: post.kind === 'answer' ? Number(post.id) : null,
    wallPromptId: post.kind === 'prompt' ? Number(post.id) : null,
  });
}

function addEarlierPosts(db: DatabaseSync, userId: string): void {
  const posts = db.prepare(`${POSTS} AND userId = ? ORDER BY at, id`).all(userId) as unknown as WallPost[];
  for (const post of posts) addPost(db, post);
}

/** Lets the writer's map, if they have one, grow with something they just posted under their name. */
export function growFromWall(db: DatabaseSync, kind: WallPost['kind'], id: number): void {
  const post = db.prepare(`${POSTS} AND kind = ? AND id = ?`).get(kind, id) as unknown as WallPost | undefined;
  if (!post) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    addPost(db, post);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Runs once per database: maps made before the wall counted get what their owners had already posted. */
export function addWallToSavedMaps(db: DatabaseSync): number {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (Number(version) >= 2) return 0;
  let grown = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { userId } of db.prepare('SELECT user_id AS userId FROM love_maps').all() as Array<{ userId: string }>) {
      const before = countNodes(db, userId);
      addEarlierPosts(db, userId);
      if (countNodes(db, userId) > before) grown += 1;
    }
    db.exec('PRAGMA user_version = 2');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return grown;
}

// ---------- the map reader: only for members who said yes ----------

/**
 * Everyone whose words may be sent to a model, as a subquery of user ids (spec 010). Whatever sends words asks this
 * right before each request, not once at the start, so a no counts from that moment.
 */
export const READERS = `SELECT m.user_id FROM love_maps m JOIN users u ON u.id = m.user_id
  WHERE m.reading_version = '${READING_VERSION}' AND u.deleted_at IS NULL AND u.banned_at IS NULL`;

export function isReading(db: DatabaseSync, userId: string): boolean {
  return db.prepare(`SELECT 1 WHERE ? IN (${READERS})`).get(userId) !== undefined;
}

export function startReading(db: DatabaseSync, userId: string, now: number): void {
  db.prepare('UPDATE love_maps SET reading_version = ?, reading_at = ? WHERE user_id = ?').run(READING_VERSION, now, userId);
}

/** Also deletes what a model worked out about them. Their map and its quotes stay. */
export function stopReading(db: DatabaseSync, userId: string): void {
  const nodes = 'SELECT id FROM love_nodes WHERE user_id = ?';
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE love_maps SET reading_version = NULL, reading_at = NULL, next_question = NULL WHERE user_id = ?').run(userId);
    db.prepare('UPDATE love_nodes SET subjects = NULL WHERE user_id = ?').run(userId);
    db.prepare(`DELETE FROM love_bonds WHERE a_id IN (${nodes}) OR b_id IN (${nodes})`).run(userId, userId);
    db.prepare(`DELETE FROM love_links WHERE later_id IN (${nodes})`).run(userId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function knownThings(db: DatabaseSync, userId: string): Known[] {
  return (
    db.prepare('SELECT id, quote FROM love_nodes WHERE user_id = ? ORDER BY id').all(userId) as unknown as Known[]
  ).map(({ id, quote }) => ({ id: Number(id), quote }));
}

/** Joins up a new map. Anything the member removed meanwhile is skipped. */
export async function connectMap(db: DatabaseSync, reader: MapReader, userId: string): Promise<void> {
  if (!isReading(db, userId)) return;
  const pairs = await reader.connect(knownThings(db, userId));
  if (!isReading(db, userId)) return;
  const link = db.prepare(
    `INSERT OR IGNORE INTO love_links (earlier_id, later_id)
     SELECT a.id, b.id FROM love_nodes a, love_nodes b WHERE a.id = ? AND b.id = ? AND a.user_id = ? AND b.user_id = ?`,
  );
  for (const [earlier, later] of pairs) link.run(earlier, later, userId, userId);
}

export async function chooseNextQuestion(db: DatabaseSync, reader: MapReader, userId: string): Promise<void> {
  if (!isReading(db, userId)) return;
  const { asked } = db.prepare('SELECT asked FROM love_maps WHERE user_id = ?').get(userId) as { asked: string };
  const done = JSON.parse(asked) as string[];
  const open = GROW_QUESTIONS.map((question) => question.id).filter((id) => !done.includes(id));
  const next = await reader.nextQuestion(knownThings(db, userId), open);
  if (isReading(db, userId)) db.prepare('UPDATE love_maps SET next_question = ? WHERE user_id = ?').run(next, userId);
}

/**
 * Lets the map respond to something its owner posted on the wall. This is the only place the reader gets text from
 * outside the map, and it reads the member's own row in `answers` or `prompts` alone: never tables, rooms, other
 * people's words, or anonymous posts.
 */
export async function learnFromWall(
  db: DatabaseSync,
  reader: MapReader,
  kind: WallPost['kind'],
  id: number,
  now: () => number,
): Promise<void> {
  const find = () => db.prepare(`${POSTS} AND kind = ? AND id = ?`).get(kind, id) as unknown as WallPost | undefined;
  const post = find();
  if (!post) return;
  const { userId } = post;
  if (!isReading(db, userId)) return growFromWall(db, kind, id);
  const nodes = await reader.pickFromWall(post.text, kind);
  // Each step takes a moment: the post may be deleted by now, or reading turned off.
  if (!find()) return;
  if (!isReading(db, userId)) return growFromWall(db, kind, id);
  const thoughts = await reader.place(nodes, knownThings(db, userId));
  if (!find()) return;
  if (!isReading(db, userId)) return growFromWall(db, kind, id);
  if (thoughts.length === 0) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    addThoughts(db, userId, thoughts, {
      room: MAX_MAP_NODES - countNodes(db, userId),
      now: now(),
      wallAnswerId: kind === 'answer' ? id : null,
      wallPromptId: kind === 'prompt' ? id : null,
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function getLoveMap(db: DatabaseSync, userId: string, now: number, timeZone: string): LoveMapView | null {
  const map = db
    .prepare('SELECT share_token AS shareToken, asked, next_question AS next, updated_at AS updatedAt FROM love_maps WHERE user_id = ?')
    .get(userId) as
    | { shareToken: string | null; asked: string; next: string | null; updatedAt: number }
    | undefined;
  if (!map) {
    return null;
  }
  const rows = db.prepare('SELECT * FROM love_nodes WHERE user_id = ? ORDER BY id').all(userId) as unknown as NodeRow[];
  const profiles = loadProfiles(db);
  const index = rarityIndexFor(profiles.values());
  const opensAt = Number(map.updatedAt) + GROW_EVERY_MS;
  const daysOpen = now > opensAt ? calendarDay(now, timeZone) - calendarDay(opensAt, timeZone) : 0;
  const read = (
    db
      .prepare('SELECT l.earlier_id AS a, l.later_id AS b FROM love_links l JOIN love_nodes n ON n.id = l.later_id WHERE n.user_id = ?')
      .all(userId) as unknown as Array<{ a: number; b: number }>
  ).map(({ a, b }): [number, number] => [Number(a), Number(b)]);
  // Where the reader found a real connection, it replaces the guess. Everything else keeps the guess, so nothing is alone.
  const guessed = linkNodes(rows.map((row) => ({ id: Number(row.id), category: row.category, theme: row.theme })));
  return {
    shareToken: map.shareToken,
    mapCount: profiles.size,
    reading: isReading(db, userId),
    links: [...guessed.filter(([, later]) => !read.some(([, b]) => b === later)), ...read],
    growth: {
      questions: nextQuestions(map.asked, map.next, daysOpen),
      opensAt: opensAt > now ? opensAt : null,
      refreshAt: nextMidnight(now, timeZone),
      full: rows.length >= MAX_MAP_NODES,
    },
    nodes: rows.map((row) => ({
      id: Number(row.id),
      quote: row.quote,
      category: row.category,
      said: row.said,
      rarity: Math.round(index.weight(row.concept) * 100) / 100,
      others: Math.max(0, index.usersWith(row.concept) - 1),
      addedAt: row.created_at === null ? null : Number(row.created_at),
      mentions: Number(row.mentions),
      fromWall: row.wall_answer_id !== null ? 'answer' : row.wall_prompt_id !== null ? 'prompt' : null,
    })),
  };
}

/** Runs once per database: maps saved before quotes were kept whole get theirs repaired. Returns how many changed. */
export function repairSavedMaps(db: DatabaseSync): number {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (Number(version) >= 1) return 0;
  let changed = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const update = db.prepare('UPDATE love_nodes SET concept = ?, label = ?, category = ?, theme = ?, quote = ?, said = ?, mentions = ? WHERE id = ?');
    const remove = db.prepare('DELETE FROM love_nodes WHERE id = ?');
    for (const { userId } of db.prepare('SELECT user_id AS userId FROM love_maps').all() as Array<{ userId: string }>) {
      const rows = db.prepare('SELECT * FROM love_nodes WHERE user_id = ? ORDER BY id').all(userId) as unknown as NodeRow[];
      const before = rows.map((row) => ({ ...toNode(row), said: row.said ?? undefined, mentions: Number(row.mentions), row: Number(row.id) }));
      const after = repairQuotes(before);
      const same = after.length === before.length && after.every((node, i) => node.quote === before[i].quote);
      if (same || after.length < MIN_MAP_NODES) continue;
      for (const { row } of before) if (!after.some((node) => node.row === row)) remove.run(row);
      for (const node of after) {
        update.run(node.id, node.label, node.category, node.theme ?? null, node.quote, node.said ?? null, node.mentions, node.row);
      }
      changed += 1;
    }
    db.exec('PRAGMA user_version = 1');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return changed;
}

export function countNodes(db: DatabaseSync, userId: string): number {
  return Number((db.prepare('SELECT COUNT(*) AS n FROM love_nodes WHERE user_id = ?').get(userId) as { n: number }).n);
}

export function removeLoveNode(db: DatabaseSync, userId: string, nodeId: number): 'removed' | 'missing' | 'too-few' {
  const node = db.prepare('SELECT * FROM love_nodes WHERE id = ? AND user_id = ?').get(nodeId, userId) as unknown as
    | NodeRow
    | undefined;
  if (!node) {
    return 'missing';
  }
  if (countNodes(db, userId) <= MIN_MAP_NODES) {
    return 'too-few';
  }
  db.prepare('UPDATE answers SET off_map = 1 WHERE id = ?').run(node.wall_answer_id);
  db.prepare('UPDATE prompts SET off_map = 1 WHERE id = ?').run(node.wall_prompt_id);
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
export function overlapWithShared(db: DatabaseSync, ownerId: string, visitor: readonly LoveNode[], meaning?: Meaning): OverlapResult {
  const profiles = loadProfiles(db);
  const owner = profiles.get(ownerId) ?? { id: ownerId, nodes: [] };
  const overlap = computeOverlap({ id: 'visitor', nodes: [...visitor] }, owner, rarityIndexFor(profiles.values()), meaning);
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
    letsAiReadWhatYouWrite: isReading(db, userId),
    saidYesToAiAt: map.reading_at === null ? null : new Date(Number(map.reading_at)).toISOString(),
    saidYesToWordingOf: map.reading_version,
    nextQuestionChosenForYou: map.next_question,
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
      subjects: row.subjects === null ? null : (JSON.parse(row.subjects) as string[]),
      addedAt: row.created_at === null ? null : new Date(Number(row.created_at)).toISOString(),
      timesMentioned: Number(row.mentions),
      fromTheWall: row.wall_answer_id !== null || row.wall_prompt_id !== null,
    })),
  };
}
