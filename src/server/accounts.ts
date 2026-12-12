/**
 * Invite-only accounts: invites, passkey credentials, sessions and bans.
 *
 * Identity is a user row. You get one by redeeming an unused invite and registering a passkey;
 * after that a passkey sign-in gives the browser a session cookie. Only a hash of the session
 * token is stored, so a database leak does not hand out live sessions.
 */

import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export const SESSION_TTL_MS = 180 * 24 * 60 * 60_000;
export const DEFAULT_INVITE_QUOTA = 5;
export const RECOVERY_CODE_COUNT = 6;

/** No 0/O, 1/I/L: invite and recovery codes get read aloud and typed from phones. */
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INVITE_LENGTH = 10;
const INVITE_PATTERN = new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_LENGTH}}$`);
const RECOVERY_LENGTH = 16;
const RECOVERY_PREFIX_LENGTH = 4;
const RECOVERY_PATTERN = new RegExp(`^[${INVITE_ALPHABET}]{${RECOVERY_LENGTH}}$`);

export interface StoredCredential {
  id: string;
  userId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
}

export interface Account {
  id: string;
  displayName: string | null;
  invitesLeft: number;
}

export interface InviteView {
  code: string;
  createdAt: string;
  joinedName: string | null;
  joinedAt: string | null;
}

export interface InviteLookup {
  valid: boolean;
  inviterName: string | null;
}

// ---------- invites ----------

export function normalizeInviteCode(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const code = raw.trim().toUpperCase().replace(/[\s-]/g, '');
  return INVITE_PATTERN.test(code) ? code : null;
}

function newInviteCode(): string {
  // Rejection sampling keeps every letter equally likely.
  let code = '';
  while (code.length < INVITE_LENGTH) {
    for (const byte of randomBytes(INVITE_LENGTH * 2)) {
      if (byte < 248 && code.length < INVITE_LENGTH) {
        code += INVITE_ALPHABET[byte % INVITE_ALPHABET.length];
      }
    }
  }
  return code;
}

export function invitesLeft(db: DatabaseSync, userId: string): number {
  const row = db
    .prepare(
      `SELECT u.invite_quota AS quota,
              (SELECT COUNT(*) FROM invites i WHERE i.inviter_id = u.id) AS used
         FROM users u WHERE u.id = ?`,
    )
    .get(userId) as { quota: number; used: number } | undefined;
  if (!row) {
    return 0;
  }
  return Math.max(0, Number(row.quota) - Number(row.used));
}

/** A member's invite, counted against their quota. Null when they have none left. */
export function createMemberInvite(db: DatabaseSync, userId: string, now: number): string | null {
  if (invitesLeft(db, userId) <= 0) {
    return null;
  }
  const code = newInviteCode();
  db.prepare('INSERT INTO invites (code, inviter_id, created_at) VALUES (?, ?, ?)').run(code, userId, now);
  return code;
}

/**
 * Makes every invite a member still has, so their codes are ready to share the moment they
 * open the list. Running it again makes nothing new.
 */
export function ensureMemberInvites(db: DatabaseSync, userId: string, now: number): void {
  for (let left = invitesLeft(db, userId); left > 0; left -= 1) {
    createMemberInvite(db, userId, now);
  }
}

/** Operator invites from the command line: no inviter, no quota. */
export function createRootInvites(db: DatabaseSync, count: number, now: number): string[] {
  const insert = db.prepare('INSERT INTO invites (code, inviter_id, created_at) VALUES (?, NULL, ?)');
  const codes: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const code = newInviteCode();
    insert.run(code, now);
    codes.push(code);
  }
  return codes;
}

/** Single-use invite minted by the waitlist drip dispatcher, with optional expiry. */
export function createWaitlistInvite(db: DatabaseSync, now: number, expiresAt: number | null = null): string {
  const code = newInviteCode();
  db.prepare('INSERT INTO invites (code, inviter_id, created_at, expires_at) VALUES (?, NULL, ?, ?)').run(
    code,
    now,
    expiresAt,
  );
  return code;
}

/** Reads INITIAL_INVITES: a whole number from 0 to 100, anything else counts as 0. */
export function parseInviteCount(raw: string | undefined): number {
  const value = Math.floor(Number(raw?.trim() || 0));
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

/**
 * Startup invites for hosts without a shell (e.g. a free plan whose disk is wiped on restart).
 * Until anyone has joined, makes sure `count` unused root invites exist and returns them, so a
 * restart shows the same links instead of minting more. Once someone has joined, members
 * invite everyone else and this returns nothing.
 */
export function ensureStartupInvites(db: DatabaseSync, count: number, now: number): string[] {
  if (count <= 0) {
    return [];
  }
  const joined = db.prepare('SELECT 1 FROM invites WHERE used_by IS NOT NULL LIMIT 1').get();
  if (joined) {
    return [];
  }
  const unusedRootInvites = (): string[] =>
    (
      db
        .prepare('SELECT code FROM invites WHERE inviter_id IS NULL AND used_by IS NULL ORDER BY created_at, code')
        .all() as unknown as Array<{ code: string }>
    ).map((row) => row.code);
  createRootInvites(db, Math.max(0, count - unusedRootInvites().length), now);
  return unusedRootInvites();
}

export function lookupInvite(db: DatabaseSync, code: string, now = Date.now()): InviteLookup {
  const row = db
    .prepare(
      `SELECT i.used_by AS usedBy, u.display_name AS inviterName, u.banned_at AS inviterBanned,
              i.inviter_id AS inviterId, i.expires_at AS expiresAt
         FROM invites i LEFT JOIN users u ON u.id = i.inviter_id
        WHERE i.code = ?`,
    )
    .get(code) as
    | {
        usedBy: string | null;
        inviterName: string | null;
        inviterBanned: number | null;
        inviterId: string | null;
        expiresAt: number | null;
      }
    | undefined;
  // An invite from someone who was banned, already used, or expired no longer works.
  if (!row || row.usedBy !== null || row.inviterBanned !== null || (row.expiresAt !== null && row.expiresAt <= now)) {
    return { valid: false, inviterName: null };
  }
  return { valid: true, inviterName: row.inviterId === null ? null : (row.inviterName ?? 'Someone') };
}

export function listInvites(db: DatabaseSync, userId: string): InviteView[] {
  const rows = db
    .prepare(
      `SELECT i.code, i.created_at AS createdAt, i.used_at AS usedAt, u.display_name AS joinedName,
              i.used_by AS usedBy
         FROM invites i LEFT JOIN users u ON u.id = i.used_by
        WHERE i.inviter_id = ?
        ORDER BY i.created_at, i.rowid`,
    )
    .all(userId) as Array<{
    code: string;
    createdAt: number;
    usedAt: number | null;
    joinedName: string | null;
    usedBy: string | null;
  }>;
  return rows.map((row) => ({
    code: row.code,
    createdAt: new Date(row.createdAt).toISOString(),
    joinedName: row.usedBy === null ? null : (row.joinedName ?? 'Someone'),
    joinedAt: row.usedAt === null ? null : new Date(row.usedAt).toISOString(),
  }));
}

// ---------- accounts ----------

export function newUserId(): string {
  return randomUUID();
}

export function getAccount(db: DatabaseSync, userId: string): Account | null {
  const row = db
    .prepare('SELECT id, display_name AS displayName FROM users WHERE id = ? AND banned_at IS NULL')
    .get(userId) as { id: string; displayName: string | null } | undefined;
  if (!row) {
    return null;
  }
  return { id: row.id, displayName: row.displayName, invitesLeft: invitesLeft(db, row.id) };
}

/**
 * A pre-launch cookie identity may become a passkey account, keeping its posts — but only if
 * it is a plain cookie user: no passkey yet, not banned, not the seed author.
 */
export function canClaimLegacyUser(db: DatabaseSync, userId: string, seedAuthorId: string): boolean {
  if (userId === seedAuthorId) {
    return false;
  }
  const row = db
    .prepare(
      `SELECT u.banned_at AS banned, (SELECT COUNT(*) FROM credentials c WHERE c.user_id = u.id) AS creds
         FROM users u WHERE u.id = ?`,
    )
    .get(userId) as { banned: number | null; creds: number } | undefined;
  return row !== undefined && row.banned === null && Number(row.creds) === 0;
}

export interface RegisterInput {
  userId: string;
  displayName: string;
  inviteCode: string;
  credential: Omit<StoredCredential, 'userId'>;
}

/**
 * Redeems the invite and creates the account in one transaction. Returns false when the invite
 * was used (or its inviter banned) in the meantime, so two people racing for one link cannot
 * both get in.
 */
export function registerAccount(db: DatabaseSync, input: RegisterInput, now: number): boolean {
  db.exec('BEGIN IMMEDIATE');
  try {
    const invite = db
      .prepare(
        `SELECT i.inviter_id AS inviterId FROM invites i LEFT JOIN users u ON u.id = i.inviter_id
          WHERE i.code = ? AND i.used_by IS NULL AND u.banned_at IS NULL
            AND (i.expires_at IS NULL OR i.expires_at > ?)`,
      )
      .get(input.inviteCode, now) as { inviterId: string | null } | undefined;
    if (!invite) {
      db.exec('ROLLBACK');
      return false;
    }

    db.prepare(
      `INSERT INTO users (id, display_name, created_at, invited_by, invite_quota) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, invited_by = excluded.invited_by`,
    ).run(input.userId, input.displayName, now, invite.inviterId, DEFAULT_INVITE_QUOTA);

    db.prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ?').run(
      input.userId,
      now,
      input.inviteCode,
    );

    // If this invite came from the waitlist drip, mark the waitlist record as joined.
    db.prepare(
      `UPDATE waitlist_entries
          SET status = 'joined', joined_at = ?, joined_user_id = ?, updated_at = ?
        WHERE invite_code = ?`,
    ).run(now, input.userId, now, input.inviteCode);

    db.prepare(
      `INSERT INTO credentials (id, user_id, public_key, counter, transports, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      input.credential.id,
      input.userId,
      input.credential.publicKey,
      input.credential.counter,
      JSON.stringify(input.credential.transports),
      now,
    );

    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// ---------- credentials ----------

export function findCredential(db: DatabaseSync, credentialId: string): StoredCredential | null {
  const row = db
    .prepare(
      `SELECT c.id, c.user_id AS userId, c.public_key AS publicKey, c.counter, c.transports
         FROM credentials c JOIN users u ON u.id = c.user_id
        WHERE c.id = ? AND u.banned_at IS NULL`,
    )
    .get(credentialId) as
    | { id: string; userId: string; publicKey: Uint8Array; counter: number; transports: string }
    | undefined;
  if (!row) {
    return null;
  }
  let transports: string[] = [];
  try {
    const parsed = JSON.parse(row.transports) as unknown;
    transports = Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    transports = [];
  }
  return {
    id: row.id,
    userId: row.userId,
    publicKey: new Uint8Array(row.publicKey),
    counter: Number(row.counter),
    transports,
  };
}

export function recordCredentialUse(db: DatabaseSync, credentialId: string, counter: number, now: number): void {
  db.prepare('UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?').run(counter, now, credentialId);
}

// ---------- recovery codes ----------

function newRandomCode(length: number): string {
  let code = '';
  while (code.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte < 248 && code.length < length) {
        code += INVITE_ALPHABET[byte % INVITE_ALPHABET.length];
      }
    }
  }
  return code;
}

export function normalizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const code = raw.trim().toUpperCase().replace(/[\s-]/g, '');
  return RECOVERY_PATTERN.test(code) ? code : null;
}

export function formatRecoveryCode(code: string): string {
  return code.length === RECOVERY_LENGTH
    ? `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}-${code.slice(12, 16)}`
    : code;
}

function hashRecoveryCode(normalizedCode: string, saltHex: string): string {
  return scryptSync(normalizedCode, Buffer.from(saltHex, 'hex'), 32).toString('hex');
}

export interface RecoveryCodeStatusView {
  remaining: number;
  createdAt: string | null;
}

export function getRecoveryCodeStatus(db: DatabaseSync, userId: string): RecoveryCodeStatusView {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS remaining, MAX(created_at) AS createdAt
         FROM recovery_codes
        WHERE user_id = ? AND used_at IS NULL`,
    )
    .get(userId) as { remaining: number; createdAt: number | null } | undefined;
  return {
    remaining: Number(row?.remaining ?? 0),
    createdAt: row?.createdAt != null ? new Date(row.createdAt).toISOString() : null,
  };
}

/**
 * Generates a fresh batch of single-use recovery codes for a member, replacing any previously
 * unused codes. Plaintext codes are returned once and only salted scrypt hashes are stored.
 */
export function generateRecoveryCodes(db: DatabaseSync, userId: string, now: number): string[] {
  const rawCodes: string[] = [];
  const entries: Array<{ prefix: string; salt: string; hash: string }> = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i += 1) {
    const raw = newRandomCode(RECOVERY_LENGTH);
    const salt = randomBytes(16).toString('hex');
    const hash = hashRecoveryCode(raw, salt);
    rawCodes.push(formatRecoveryCode(raw));
    entries.push({ prefix: raw.slice(0, RECOVERY_PREFIX_LENGTH), salt, hash });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ? AND used_at IS NULL').run(userId);
    const insert = db.prepare(
      `INSERT INTO recovery_codes (user_id, code_prefix, salt, code_hash, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const entry of entries) {
      insert.run(userId, entry.prefix, entry.salt, entry.hash, now);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return rawCodes;
}

export interface MatchedRecoveryCode {
  id: number;
  userId: string;
  displayName: string | null;
}

/** Finds an unused recovery code for a non-banned member using constant-time hash comparison. */
export function findMatchingRecoveryCode(db: DatabaseSync, normalizedCode: string): MatchedRecoveryCode | null {
  const prefix = normalizedCode.slice(0, RECOVERY_PREFIX_LENGTH);
  const rows = db
    .prepare(
      `SELECT r.id, r.user_id AS userId, r.salt, r.code_hash AS codeHash, u.display_name AS displayName
         FROM recovery_codes r JOIN users u ON u.id = r.user_id
        WHERE r.code_prefix = ? AND r.used_at IS NULL AND u.banned_at IS NULL`,
    )
    .all(prefix) as Array<{
    id: number;
    userId: string;
    salt: string;
    codeHash: string;
    displayName: string | null;
  }>;

  for (const row of rows) {
    const computed = Buffer.from(hashRecoveryCode(normalizedCode, row.salt), 'hex');
    const stored = Buffer.from(row.codeHash, 'hex');
    if (computed.length === stored.length && timingSafeEqual(computed, stored)) {
      return { id: Number(row.id), userId: row.userId, displayName: row.displayName };
    }
  }
  return null;
}

export interface RedeemRecoveryInput {
  recoveryCodeId: number;
  userId: string;
  credential: Omit<StoredCredential, 'userId'>;
}

/**
 * Atomically marks a recovery code as used and registers a new passkey for the member.
 * Returns false if the code was already used or the member was banned in the meantime.
 */
export function redeemRecoveryCode(db: DatabaseSync, input: RedeemRecoveryInput, now: number): boolean {
  db.exec('BEGIN IMMEDIATE');
  try {
    const user = db
      .prepare('SELECT id FROM users WHERE id = ? AND banned_at IS NULL')
      .get(input.userId) as { id: string } | undefined;
    if (!user) {
      db.exec('ROLLBACK');
      return false;
    }

    const updated = db
      .prepare('UPDATE recovery_codes SET used_at = ? WHERE id = ? AND user_id = ? AND used_at IS NULL')
      .run(now, input.recoveryCodeId, input.userId);
    if (Number(updated.changes) === 0) {
      db.exec('ROLLBACK');
      return false;
    }

    db.prepare(
      `INSERT INTO credentials (id, user_id, public_key, counter, transports, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      input.credential.id,
      input.userId,
      input.credential.publicKey,
      input.credential.counter,
      JSON.stringify(input.credential.transports),
      now,
    );

    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// ---------- sessions ----------

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(db: DatabaseSync, userId: string, now: number): string {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    hashToken(token),
    userId,
    now,
    now + SESSION_TTL_MS,
  );
  return token;
}

/** The signed-in user for a session token, or null if missing, expired or banned. */
export function userForSession(db: DatabaseSync, token: string | undefined, now: number): string | null {
  if (!token || token.length > 128) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT s.user_id AS userId FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.banned_at IS NULL`,
    )
    .get(hashToken(token), now) as { userId: string } | undefined;
  return row?.userId ?? null;
}

export function deleteSession(db: DatabaseSync, token: string | undefined): void {
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }
}

export const SESSION_PURGE_INTERVAL_MS = 60 * 60_000;

export interface SessionPurgeSchedule {
  stop: () => void;
}

export function purgeExpiredSessions(db: DatabaseSync, now: number): void {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
}

/**
 * Purges expired sessions immediately and schedules recurring cleanup.
 * The timer is unref'd so it never keeps the process alive on its own; call `stop()`
 * before closing the database.
 */
export function startSessionPurgeSchedule(
  db: DatabaseSync,
  options: { intervalMs?: number; now?: () => number } = {},
): SessionPurgeSchedule {
  const intervalMs = options.intervalMs ?? SESSION_PURGE_INTERVAL_MS;
  const now = options.now ?? Date.now;

  purgeExpiredSessions(db, now());
  const timer = setInterval(() => {
    purgeExpiredSessions(db, now());
  }, intervalMs);
  timer.unref();

  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}

// ---------- moderation ----------

/** Everyone this person invited, and everyone they invited, and so on. */
export function inviteBranch(db: DatabaseSync, userId: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE branch(id) AS (
         SELECT id FROM users WHERE invited_by = ?
         UNION
         SELECT u.id FROM users u JOIN branch b ON u.invited_by = b.id
       )
       SELECT id FROM branch`,
    )
    .all(userId) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

/** Bans signs the person out everywhere and stops their passkeys and unused invites working. */
export function banUser(db: DatabaseSync, userId: string, now: number): boolean {
  const result = db.prepare('UPDATE users SET banned_at = ? WHERE id = ? AND banned_at IS NULL').run(now, userId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return Number(result.changes) > 0;
}

export function unbanUser(db: DatabaseSync, userId: string): boolean {
  const result = db.prepare('UPDATE users SET banned_at = NULL WHERE id = ?').run(userId);
  return Number(result.changes) > 0;
}
