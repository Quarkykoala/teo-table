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
  FOREIGN KEY (user_id) REFERENCES users(id)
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
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Signed-in browsers. Only a SHA-256 of the cookie token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Invite links. inviter_id is NULL for invites made by the operator from the command line.
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  inviter_id TEXT,
  created_at INTEGER NOT NULL,
  used_by TEXT,
  used_at INTEGER,
  FOREIGN KEY (inviter_id) REFERENCES users(id),
  FOREIGN KEY (used_by) REFERENCES users(id)
);

-- Guest trial answers held until passkey registration completes or a moderator approves.
CREATE TABLE IF NOT EXISTS trial_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  display_name TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  compose_ms INTEGER NOT NULL DEFAULT 0,
  keystrokes INTEGER NOT NULL DEFAULT 0,
  spoken_ms INTEGER NOT NULL DEFAULT 0,
  spoken_chars INTEGER NOT NULL DEFAULT 0,
  email TEXT,
  status TEXT NOT NULL DEFAULT 'pending_passkey',
  registration_token_hash TEXT,
  registration_expires_at INTEGER,
  invite_code TEXT,
  ip_hash TEXT,
  device_hash TEXT,
  published_answer_id INTEGER,
  published_user_id TEXT,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  published_at INTEGER,
  FOREIGN KEY (prompt_id) REFERENCES prompts(id),
  FOREIGN KEY (invite_code) REFERENCES invites(code),
  FOREIGN KEY (published_answer_id) REFERENCES answers(id),
  FOREIGN KEY (published_user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_prompts_user ON prompts(user_id);
CREATE INDEX IF NOT EXISTS idx_credentials_user ON credentials(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_invites_inviter ON invites(inviter_id);
CREATE INDEX IF NOT EXISTS idx_answers_prompt ON answers(prompt_id, id);
CREATE INDEX IF NOT EXISTS idx_answers_user ON answers(user_id);
CREATE INDEX IF NOT EXISTS idx_reports_item ON reports(item_type, item_id);
CREATE INDEX IF NOT EXISTS idx_trial_answers_status ON trial_answers(status, created_at);
CREATE INDEX IF NOT EXISTS idx_trial_answers_token ON trial_answers(registration_token_hash);
CREATE INDEX IF NOT EXISTS idx_trial_answers_invite ON trial_answers(invite_code);
`;

export function createDatabase(filename: string): DatabaseSync {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  return db;
}

/** Columns added after v1; older databases get them on startup. */
const ADDED_COLUMNS: Array<[table: string, column: string, definition: string]> = [
  ['prompts', 'spoken_ms', 'INTEGER NOT NULL DEFAULT 0'],
  ['prompts', 'spoken_chars', 'INTEGER NOT NULL DEFAULT 0'],
  ['answers', 'spoken_ms', 'INTEGER NOT NULL DEFAULT 0'],
  ['answers', 'spoken_chars', 'INTEGER NOT NULL DEFAULT 0'],
  // Invite-only accounts: who invited whom, bans, and how many invites each person gets.
  ['users', 'invited_by', 'TEXT'],
  ['users', 'banned_at', 'INTEGER'],
  ['users', 'invite_quota', 'INTEGER NOT NULL DEFAULT 5'],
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
    `INSERT INTO prompts (user_id, text, anonymous, compose_ms, keystrokes, created_at)
     VALUES (?, ?, 0, 0, ?, ?)`,
  );

  insertUser.run(SEED_AUTHOR_ID, SEED_AUTHOR_NAME, now);
  const firstCreatedAt = now - SEED_PROMPTS.length * 60_000;
  SEED_PROMPTS.forEach((text, index) => {
    insertPrompt.run(SEED_AUTHOR_ID, text, text.length, firstCreatedAt + index * 60_000);
  });

  return true;
}
