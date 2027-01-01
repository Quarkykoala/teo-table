import { DatabaseSync } from 'node:sqlite';
import { SEED_AUTHOR_ID, SEED_AUTHOR_NAME, SEED_PROMPTS } from './seed.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  compose_ms INTEGER NOT NULL DEFAULT 0,
  keystrokes INTEGER NOT NULL DEFAULT 0,
  spoken_ms INTEGER NOT NULL DEFAULT 0,
  spoken_chars INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Retain the date when a moderator removes the thread so a restart cannot restore it.
CREATE TABLE IF NOT EXISTS daily_prompts (
  day INTEGER PRIMARY KEY,
  prompt_id INTEGER UNIQUE REFERENCES prompts(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  compose_ms INTEGER NOT NULL DEFAULT 0,
  keystrokes INTEGER NOT NULL DEFAULT 0,
  spoken_ms INTEGER NOT NULL DEFAULT 0,
  spoken_chars INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (prompt_id) REFERENCES prompts(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_type TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(item_type, item_id, user_id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Passkeys. id is the WebAuthn credential id (base64url); a person may register several.
CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  label TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Signed-in browsers. Only a SHA-256 of the cookie token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  credential_id TEXT,
  created_at INTEGER NOT NULL,
  reauthenticated_at INTEGER,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- One-time recovery codes. Only salted scrypt hashes are stored; plaintext is never persisted.
CREATE TABLE IF NOT EXISTS recovery_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Invite links. inviter_id is NULL for invites made by the operator from the command line.
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  inviter_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  used_by TEXT,
  used_at INTEGER,
  FOREIGN KEY (inviter_id) REFERENCES users(id),
  FOREIGN KEY (used_by) REFERENCES users(id)
);

-- Multi-use group invites. One code lets a whole group join; users.invited_by and
-- users.invite_group trace each joiner back to the code and whoever made it.
CREATE TABLE IF NOT EXISTS group_invites (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  inviter_id TEXT NULL REFERENCES users(id),
  max_uses INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NULL,
  revoked_at INTEGER NULL
);

-- Email waitlist queue, isolated from public wall tables so no PII appears in /api/wall.
CREATE TABLE IF NOT EXISTS waitlist_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_hash TEXT NOT NULL UNIQUE,
  email_encrypted TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  invite_code TEXT UNIQUE,
  unsubscribe_token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  invited_at INTEGER,
  joined_at INTEGER,
  joined_user_id TEXT,
  expired_at INTEGER,
  suppressed_at INTEGER,
  suppression_reason TEXT,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (invite_code) REFERENCES invites(code),
  FOREIGN KEY (joined_user_id) REFERENCES users(id)
);

-- Suppressed waitlist addresses (unsubscribed or bounced) skipped by future drip runs.
CREATE TABLE IF NOT EXISTS waitlist_suppressions (
  email_hash TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Table for two: a private two-person table with a prompt and two seats.
CREATE TABLE IF NOT EXISTS tables (
  id TEXT PRIMARY KEY,
  prompt TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revealed_at INTEGER
);

CREATE TABLE IF NOT EXISTS table_seats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  country TEXT NOT NULL,
  answer_body TEXT,
  compose_ms INTEGER NOT NULL DEFAULT 0,
  submitted_at INTEGER,
  UNIQUE(table_id, user_id),
  FOREIGN KEY (table_id) REFERENCES tables(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS table_queue (
  user_id TEXT PRIMARY KEY,
  country TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Rooms after a table (spec 007): both people opt in from a pop-up; either can leave.
CREATE TABLE IF NOT EXISTS room_invites (
  table_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('yes', 'no')),
  decided_at INTEGER NOT NULL,
  PRIMARY KEY (table_id, user_id),
  FOREIGN KEY (table_id) REFERENCES tables(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL UNIQUE,
  opened_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_by TEXT,
  close_reason TEXT CHECK (close_reason IS NULL OR close_reason IN ('left', 'reported', 'expired')),
  FOREIGN KEY (table_id) REFERENCES tables(id)
);

CREATE TABLE IF NOT EXISTS room_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  compose_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (room_id) REFERENCES rooms(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- One person never wants to be paired with another again. Never shown to the blocked person.
CREATE TABLE IF NOT EXISTS pair_blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

-- The Identity Map (spec 009): short verbatim quotes, plus the hidden concept each one matches on.
CREATE TABLE IF NOT EXISTS love_maps (
  user_id TEXT PRIMARY KEY,
  share_token TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS love_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  concept TEXT NOT NULL,
  label TEXT NOT NULL,
  category TEXT NOT NULL,
  theme TEXT,
  quote TEXT NOT NULL,
  said TEXT,
  UNIQUE(user_id, concept),
  FOREIGN KEY (user_id) REFERENCES love_maps(user_id)
);

-- What the map reader found to belong together. A link goes when either end does.
CREATE TABLE IF NOT EXISTS love_links (
  earlier_id INTEGER NOT NULL REFERENCES love_nodes(id) ON DELETE CASCADE,
  later_id INTEGER NOT NULL REFERENCES love_nodes(id) ON DELETE CASCADE,
  PRIMARY KEY (earlier_id, later_id)
);

-- What two members' things have in common, 0 to 2 (spec 010). Never shown to anyone; goes when either thing does.
CREATE TABLE IF NOT EXISTS love_bonds (
  a_id INTEGER NOT NULL REFERENCES love_nodes(id) ON DELETE CASCADE,
  b_id INTEGER NOT NULL REFERENCES love_nodes(id) ON DELETE CASCADE,
  score REAL NOT NULL,
  PRIMARY KEY (a_id, b_id)
);
CREATE INDEX IF NOT EXISTS idx_love_bonds_b ON love_bonds(b_id);

-- Posts a model thinks a person should look at (spec 010). A note for the moderator only: it hides nothing and names nobody.
CREATE TABLE IF NOT EXISTS wall_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt_id INTEGER UNIQUE REFERENCES prompts(id) ON DELETE CASCADE,
  answer_id INTEGER UNIQUE REFERENCES answers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('insult', 'threat', 'scam', 'spam')),
  score REAL NOT NULL,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  CHECK ((prompt_id IS NULL) <> (answer_id IS NULL))
);

-- A seat for the next nightly drop. outcome stays NULL until the drop has run; a paired seat is deleted.
CREATE TABLE IF NOT EXISTS drop_seats (
  user_id TEXT PRIMARY KEY,
  drop_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('unmatched', 'busy', 'missed')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_love_nodes_concept ON love_nodes(concept);
CREATE INDEX IF NOT EXISTS idx_drop_seats_due ON drop_seats(outcome, drop_at);
CREATE INDEX IF NOT EXISTS idx_room_messages_room ON room_messages(room_id, id);
CREATE INDEX IF NOT EXISTS idx_rooms_open ON rooms(closed_at, expires_at);

CREATE INDEX IF NOT EXISTS idx_prompts_user ON prompts(user_id);
CREATE INDEX IF NOT EXISTS idx_credentials_user ON credentials(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_recovery_codes_user ON recovery_codes(user_id);
CREATE INDEX IF NOT EXISTS idx_invites_inviter ON invites(inviter_id);
CREATE INDEX IF NOT EXISTS idx_group_invites_inviter ON group_invites(inviter_id);
CREATE INDEX IF NOT EXISTS idx_answers_prompt ON answers(prompt_id, id);
CREATE INDEX IF NOT EXISTS idx_answers_user ON answers(user_id);
CREATE INDEX IF NOT EXISTS idx_reports_item ON reports(item_type, item_id);
CREATE INDEX IF NOT EXISTS idx_waitlist_dispatch ON waitlist_entries(status, suppressed_at, created_at);
CREATE INDEX IF NOT EXISTS idx_waitlist_invite ON waitlist_entries(invite_code);
CREATE INDEX IF NOT EXISTS idx_table_seats_table ON table_seats(table_id);
CREATE INDEX IF NOT EXISTS idx_table_seats_user ON table_seats(user_id);
CREATE INDEX IF NOT EXISTS idx_tables_expires ON tables(expires_at);
`;

export const DEFAULT_BUSY_TIMEOUT_MS = 5_000;

export interface DatabaseOptions {
  busyTimeoutMs?: number;
}

export function parseBusyTimeoutMs(raw: string | undefined = process.env.SQLITE_BUSY_TIMEOUT_MS): number {
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_BUSY_TIMEOUT_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0) {
    return DEFAULT_BUSY_TIMEOUT_MS;
  }
  return parsed;
}

function normalizeBusyTimeoutMs(value: number | undefined): number {
  if (value === undefined) {
    return parseBusyTimeoutMs();
  }
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    return DEFAULT_BUSY_TIMEOUT_MS;
  }
  return value;
}

export function openDatabase(filename: string, options: DatabaseOptions = {}): DatabaseSync {
  const busyTimeoutMs = normalizeBusyTimeoutMs(options.busyTimeoutMs);
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

export function createDatabase(filename: string, options: DatabaseOptions = {}): DatabaseSync {
  const db = openDatabase(filename, options);
  migrate(db);
  return db;
}

/** Columns added after v1; older databases get them on startup. */
const ADDED_COLUMNS: Array<[table: string, column: string, definition: string]> = [
  ['prompts', 'spoken_ms', 'INTEGER NOT NULL DEFAULT 0'],
  ['prompts', 'spoken_chars', 'INTEGER NOT NULL DEFAULT 0'],
  ['prompts', 'last_activity_at', 'INTEGER NOT NULL DEFAULT 0'],
  ['answers', 'spoken_ms', 'INTEGER NOT NULL DEFAULT 0'],
  ['answers', 'spoken_chars', 'INTEGER NOT NULL DEFAULT 0'],
  // Invite-only accounts: who invited whom, bans, and how many invites each person gets.
  ['users', 'invited_by', 'TEXT'],
  ['users', 'banned_at', 'INTEGER'],
  ['users', 'invite_quota', 'INTEGER NOT NULL DEFAULT 5'],
  // Multi-passkey management & re-authentication freshness.
  ['credentials', 'label', 'TEXT'],
  ['sessions', 'credential_id', 'TEXT'],
  ['sessions', 'reauthenticated_at', 'INTEGER'],
  // Waitlist drip invites can expire if unused.
  ['invites', 'expires_at', 'INTEGER'],
  // Group invite code a joiner came through.
  ['users', 'invite_group', 'TEXT'],
  // Country chosen by the member for Table for two (ISO 3166-1 alpha-2, nullable).
  ['users', 'country', 'TEXT'],
  ['tables', 'revealed_at', 'INTEGER'],
  // 18+ confirmation, accepted terms, and deleted accounts (spec 008).
  ['users', 'age_confirmed_at', 'INTEGER'],
  ['users', 'terms_version', 'TEXT'],
  ['users', 'terms_accepted_at', 'INTEGER'],
  ['users', 'deleted_at', 'INTEGER'],
  // Nightly drop tables, and what each person there was shown (spec 009).
  ['tables', 'kind', "TEXT NOT NULL DEFAULT 'two'"],
  ['table_seats', 'overlap_json', 'TEXT'],
  // A map grows over time: when each thing was added, how often it came up again, and what was asked (spec 009).
  ['love_nodes', 'created_at', 'INTEGER'],
  ['love_nodes', 'mentions', 'INTEGER NOT NULL DEFAULT 1'],
  ['love_maps', 'asked', "TEXT NOT NULL DEFAULT '[]'"],
  // The yes to an earlier, narrower wording. Not used any more: see reading_version.
  ['love_maps', 'reading', 'INTEGER NOT NULL DEFAULT 0'],
  ['love_maps', 'next_question', 'TEXT'],
  // Which wording of “Let AI read what I write” the member said yes to, and when. NULL is no (spec 010).
  ['love_maps', 'reading_version', 'TEXT'],
  ['love_maps', 'reading_at', 'INTEGER'],
  // Set when a thing came from the wall, so deleting that answer takes it off the map too.
  ['love_nodes', 'wall_answer_id', 'INTEGER REFERENCES answers(id) ON DELETE CASCADE'],
  ['love_nodes', 'wall_prompt_id', 'INTEGER REFERENCES prompts(id) ON DELETE CASCADE'],
  // How well two finished table answers go together, when a model judged them (spec 010).
  ['tables', 'meter', 'INTEGER'],
  // The subjects a thing belongs to, as a JSON list. NULL until a model has sorted it (spec 010).
  ['love_nodes', 'subjects', 'TEXT'],
  // Set when the writer takes what came from a post off their map, so making a new map does not bring it back.
  ['answers', 'off_map', 'INTEGER NOT NULL DEFAULT 0'],
  ['prompts', 'off_map', 'INTEGER NOT NULL DEFAULT 0'],
];

export function migrate(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  for (const [table, column, definition] of ADDED_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
    if (!columns.some((existing) => existing.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
  db.exec(`
    UPDATE prompts
    SET last_activity_at = MAX(
      created_at,
      COALESCE(
        (SELECT MAX(a.created_at) FROM answers a
         WHERE a.prompt_id = prompts.id
           AND (SELECT COUNT(*) FROM reports r WHERE r.item_type = 'answer' AND r.item_id = a.id) < 3),
        created_at
      )
    )
    WHERE last_activity_at < created_at OR last_activity_at = 0
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_prompts_last_activity ON prompts(last_activity_at DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_invite_group ON users(invite_group)');
}

export function seedIfEmpty(db: DatabaseSync, now = Date.now()): boolean {
  const row = db.prepare('SELECT COUNT(*) AS count FROM prompts').get() as unknown as
    | { count: number }
    | undefined;
  if (Number(row?.count ?? 0) > 0) {
    return false;
  }

  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?, ?, ?)',
  );
  const insertPrompt = db.prepare(
    `INSERT INTO prompts (user_id, text, anonymous, compose_ms, keystrokes, created_at, last_activity_at)
     VALUES (?, ?, 0, 0, ?, ?, ?)`,
  );

  insertUser.run(SEED_AUTHOR_ID, SEED_AUTHOR_NAME, now);
  const firstCreatedAt = now - SEED_PROMPTS.length * 60_000;
  SEED_PROMPTS.forEach((text, index) => {
    const createdAt = firstCreatedAt + index * 60_000;
    insertPrompt.run(SEED_AUTHOR_ID, text, text.length, createdAt, createdAt);
  });

  return true;
}
