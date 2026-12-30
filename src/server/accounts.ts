/**
 * Invite-only accounts: invites, passkey credentials, sessions and bans.
 *
 * Identity is a user row. You get one by redeeming an unused invite and registering a passkey;
 * after that a passkey sign-in gives the browser a session cookie. Only a hash of the session
 * token is stored, so a database leak does not hand out live sessions.
 */

import { createHash, randomBytes, randomUUID, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { GeneratedRecoveryCodes, PasskeyView } from '../types.ts';
import { recordAgreement } from './agreement.ts';

export const SESSION_TTL_MS = 180 * 24 * 60 * 60_000;
export const REAUTH_WINDOW_MS = 15 * 60_000;
export const RECOVERY_CODE_COUNT = 8;
export const DEFAULT_INVITE_QUOTA = 5;

/** No 0/O, 1/I/L: invite and recovery codes get read aloud and typed from phones. */
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INVITE_LENGTH = 10;
const INVITE_PATTERN = new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_LENGTH}}$`);
const RECOVERY_SCRYPT_PARAMS = { N: 4096, r: 8, p: 1 } as const;
const RECOVERY_HASH_BYTES = 32;
const DUMMY_RECOVERY_SALT = '00000000000000000000000000000000';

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
  /** Label of the group invite this code belongs to, when it is a group code. */
  group?: string;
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

/** What a member is told they have: codes nobody has used yet, whether or not they have been made. */
export function invitesToShare(db: DatabaseSync, userId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM invites WHERE inviter_id = ? AND used_by IS NULL').get(userId) as { n: number };
  return invitesLeft(db, userId) + Number(row.n);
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
  const group = db
    .prepare(
      `SELECT g.label AS label, g.uses AS uses, g.max_uses AS maxUses, g.expires_at AS expiresAt,
              g.revoked_at AS revokedAt, g.inviter_id AS inviterId,
              u.display_name AS inviterName, u.banned_at AS inviterBanned
         FROM group_invites g LEFT JOIN users u ON u.id = g.inviter_id
        WHERE g.code = ?`,
    )
    .get(code) as
    | {
        label: string;
        uses: number;
        maxUses: number;
        expiresAt: number | null;
        revokedAt: number | null;
        inviterId: string | null;
        inviterName: string | null;
        inviterBanned: number | null;
      }
    | undefined;
  if (group) {
    const valid =
      group.revokedAt === null &&
      group.inviterBanned === null &&
      Number(group.uses) < Number(group.maxUses) &&
      (group.expiresAt === null || Number(group.expiresAt) > now);
    if (!valid) {
      return { valid: false, inviterName: null };
    }
    return {
      valid: true,
      inviterName: group.inviterId === null ? null : (group.inviterName ?? 'Someone'),
      group: group.label,
    };
  }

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

export interface CreateGroupInviteInput {
  label: string;
  maxUses: number;
  expiresAt?: number | null;
  inviterId?: string | null;
}

export interface GroupInviteView {
  code: string;
  label: string;
  inviterId: string | null;
  maxUses: number;
  uses: number;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
}

function newUniqueInviteCode(db: DatabaseSync): string {
  const exists = db.prepare(
    `SELECT 1 FROM invites WHERE code = ? UNION ALL SELECT 1 FROM group_invites WHERE code = ? LIMIT 1`,
  );
  for (;;) {
    const code = newInviteCode();
    if (!exists.get(code, code)) {
      return code;
    }
  }
}

/** A multi-use group invite: one code joins up to maxUses people until expiresAt. */
export function createGroupInvite(db: DatabaseSync, input: CreateGroupInviteInput, now: number): string {
  const code = newUniqueInviteCode(db);
  db.prepare(
    `INSERT INTO group_invites (code, label, inviter_id, max_uses, uses, created_at, expires_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`,
  ).run(code, input.label, input.inviterId ?? null, input.maxUses, now, input.expiresAt ?? null);
  return code;
}

export function listGroupInvites(db: DatabaseSync): GroupInviteView[] {
  const rows = db
    .prepare(
      `SELECT code, label, inviter_id AS inviterId, max_uses AS maxUses, uses,
              created_at AS createdAt, expires_at AS expiresAt, revoked_at AS revokedAt
         FROM group_invites
        ORDER BY created_at, code`,
    )
    .all() as Array<{
    code: string;
    label: string;
    inviterId: string | null;
    maxUses: number;
    uses: number;
    createdAt: number;
    expiresAt: number | null;
    revokedAt: number | null;
  }>;
  return rows.map((row) => ({
    code: row.code,
    label: row.label,
    inviterId: row.inviterId,
    maxUses: Number(row.maxUses),
    uses: Number(row.uses),
    createdAt: Number(row.createdAt),
    expiresAt: row.expiresAt === null ? null : Number(row.expiresAt),
    revokedAt: row.revokedAt === null ? null : Number(row.revokedAt),
  }));
}

export function revokeGroupInvite(db: DatabaseSync, code: string, now: number): boolean {
  const normalized = normalizeInviteCode(code);
  if (!normalized) {
    return false;
  }
  const result = db
    .prepare('UPDATE group_invites SET revoked_at = ? WHERE code = ? AND revoked_at IS NULL')
    .run(now, normalized);
  return Number(result.changes) > 0;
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
  return { id: row.id, displayName: row.displayName, invitesLeft: invitesToShare(db, row.id) };
}

/**
 * A pre-launch cookie identity may become a passkey account, keeping its posts — but only if
 * it is a plain cookie user: no passkey yet, not banned or deleted, not the seed author.
 */
export function canClaimLegacyUser(db: DatabaseSync, userId: string, seedAuthorId: string): boolean {
  if (userId === seedAuthorId) {
    return false;
  }
  const row = db
    .prepare(
      `SELECT u.banned_at AS banned, (SELECT COUNT(*) FROM credentials c WHERE c.user_id = u.id) AS creds
         FROM users u WHERE u.id = ? AND u.deleted_at IS NULL`,
    )
    .get(userId) as { banned: number | null; creds: number } | undefined;
  return row !== undefined && row.banned === null && Number(row.creds) === 0;
}

export interface RegisterInput {
  userId: string;
  displayName: string;
  inviteCode: string;
  credential: Omit<StoredCredential, 'userId'>;
  label?: string;
  /** True when they ticked both the 18+ and the terms box. Without it they are asked before posting. */
  agreed?: boolean;
}

/**
 * Redeems the invite and creates the account in one transaction. Returns false when the invite
 * was used (or its inviter banned) in the meantime, so two people racing for one link cannot
 * both get in.
 */
export function registerAccount(db: DatabaseSync, input: RegisterInput, now: number): boolean {
  db.exec('BEGIN IMMEDIATE');
  try {
    const groupInvite = db
      .prepare('SELECT inviter_id AS inviterId FROM group_invites WHERE code = ?')
      .get(input.inviteCode) as { inviterId: string | null } | undefined;

    if (groupInvite) {
      // Claim a seat atomically: a revoked, expired, capped or banned-inviter code takes none.
      const claimed = db
        .prepare(
          `UPDATE group_invites
              SET uses = uses + 1
            WHERE code = ? AND uses < max_uses AND revoked_at IS NULL
              AND (expires_at IS NULL OR expires_at > ?)
              AND (inviter_id IS NULL OR inviter_id NOT IN (
                SELECT id FROM users WHERE banned_at IS NOT NULL
              ))`,
        )
        .run(input.inviteCode, now);
      if (Number(claimed.changes) !== 1) {
        db.exec('ROLLBACK');
        return false;
      }

      db.prepare(
        `INSERT INTO users (id, display_name, created_at, invited_by, invite_quota, invite_group)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, invited_by = excluded.invited_by,
                                       invite_group = excluded.invite_group`,
      ).run(
        input.userId,
        input.displayName,
        now,
        groupInvite.inviterId,
        DEFAULT_INVITE_QUOTA,
        input.inviteCode,
      );
    } else {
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
    }

    db.prepare(
      `INSERT INTO credentials (id, user_id, public_key, counter, transports, label, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.credential.id,
      input.userId,
      input.credential.publicKey,
      input.credential.counter,
      JSON.stringify(input.credential.transports),
      input.label ?? 'Passkey',
      now,
    );
    if (input.agreed) {
      recordAgreement(db, input.userId, now);
    }

    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// ---------- credentials ----------

function parseTransports(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function inferDeviceLabel(userAgent: string | undefined): string {
  if (!userAgent) {
    return 'Passkey';
  }
  if (/iPhone/i.test(userAgent)) {
    return 'iPhone';
  }
  if (/iPad/i.test(userAgent)) {
    return 'iPad';
  }
  if (/Macintosh|Mac OS X/i.test(userAgent)) {
    return 'Mac';
  }
  if (/Android/i.test(userAgent)) {
    return 'Android phone';
  }
  if (/Windows/i.test(userAgent)) {
    return 'Windows PC';
  }
  if (/Linux/i.test(userAgent)) {
    return 'Linux device';
  }
  return 'Passkey';
}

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
  return {
    id: row.id,
    userId: row.userId,
    publicKey: new Uint8Array(row.publicKey),
    counter: Number(row.counter),
    transports: parseTransports(row.transports),
  };
}

export function listCredentials(
  db: DatabaseSync,
  userId: string,
  currentCredentialId: string | null = null,
): PasskeyView[] {
  const rows = db
    .prepare(
      `SELECT id, label, created_at AS createdAt, last_used_at AS lastUsedAt
         FROM credentials
        WHERE user_id = ?
        ORDER BY created_at ASC, id ASC`,
    )
    .all(userId) as Array<{
    id: string;
    label: string | null;
    createdAt: number;
    lastUsedAt: number | null;
  }>;
  return rows.map((row) => ({
    id: row.id,
    label: row.label && row.label.trim().length > 0 ? row.label : 'Passkey',
    createdAt: new Date(row.createdAt).toISOString(),
    lastUsedAt: row.lastUsedAt === null ? null : new Date(row.lastUsedAt).toISOString(),
    current: currentCredentialId !== null && row.id === currentCredentialId,
  }));
}

export function listCredentialDescriptors(
  db: DatabaseSync,
  userId: string,
): Array<{ id: string; transports: string[] }> {
  const rows = db
    .prepare('SELECT id, transports FROM credentials WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId) as Array<{ id: string; transports: string }>;
  return rows.map((row) => ({ id: row.id, transports: parseTransports(row.transports) }));
}

export function addCredential(
  db: DatabaseSync,
  userId: string,
  credential: Omit<StoredCredential, 'userId'>,
  label: string,
  now: number,
): PasskeyView {
  db.prepare(
    `INSERT INTO credentials (id, user_id, public_key, counter, transports, label, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    credential.id,
    userId,
    credential.publicKey,
    credential.counter,
    JSON.stringify(credential.transports),
    label,
    now,
  );
  return {
    id: credential.id,
    label,
    createdAt: new Date(now).toISOString(),
    lastUsedAt: null,
    current: false,
  };
}

export function renameCredential(
  db: DatabaseSync,
  userId: string,
  credentialId: string,
  label: string,
  currentCredentialId: string | null = null,
): PasskeyView | null {
  const result = db
    .prepare('UPDATE credentials SET label = ? WHERE id = ? AND user_id = ?')
    .run(label, credentialId, userId);
  if (Number(result.changes) === 0) {
    return null;
  }
  const row = db
    .prepare(
      'SELECT id, label, created_at AS createdAt, last_used_at AS lastUsedAt FROM credentials WHERE id = ? AND user_id = ?',
    )
    .get(credentialId, userId) as
    | { id: string; label: string | null; createdAt: number; lastUsedAt: number | null }
    | undefined;
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    label: row.label ?? 'Passkey',
    createdAt: new Date(row.createdAt).toISOString(),
    lastUsedAt: row.lastUsedAt === null ? null : new Date(row.lastUsedAt).toISOString(),
    current: currentCredentialId !== null && row.id === currentCredentialId,
  };
}

export type DeleteCredentialResult =
  | { ok: true }
  | { ok: false; reason: 'not_found' | 'last_credential' };

/**
 * Deletes a passkey and terminates any sessions bound to it. Refuses to delete the member's
 * sole remaining passkey so they cannot lock themselves out.
 */
export function deleteCredential(
  db: DatabaseSync,
  userId: string,
  credentialId: string,
): DeleteCredentialResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = db
      .prepare('SELECT 1 FROM credentials WHERE id = ? AND user_id = ?')
      .get(credentialId, userId);
    if (!owned) {
      db.exec('ROLLBACK');
      return { ok: false, reason: 'not_found' };
    }
    const countRow = db
      .prepare('SELECT COUNT(*) AS count FROM credentials WHERE user_id = ?')
      .get(userId) as { count: number } | undefined;
    if (Number(countRow?.count ?? 0) <= 1) {
      db.exec('ROLLBACK');
      return { ok: false, reason: 'last_credential' };
    }
    db.prepare('DELETE FROM credentials WHERE id = ? AND user_id = ?').run(credentialId, userId);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND credential_id = ?').run(userId, credentialId);
    db.exec('COMMIT');
    return { ok: true };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function recordCredentialUse(db: DatabaseSync, credentialId: string, counter: number, now: number): void {
  db.prepare('UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?').run(counter, now, credentialId);
}

// ---------- recovery codes ----------

export function normalizeRecoveryCode(raw: unknown): string | null {
  return normalizeInviteCode(raw);
}

export function formatRecoveryCode(normalized: string): string {
  return normalized.length === 10 ? `${normalized.slice(0, 5)}-${normalized.slice(5)}` : normalized;
}

function hashRecoveryCode(normalizedCode: string, salt: string): Buffer {
  return scryptSync(normalizedCode, salt, RECOVERY_HASH_BYTES, RECOVERY_SCRYPT_PARAMS);
}

function hashRecoveryCodeAsync(normalizedCode: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(normalizedCode, salt, RECOVERY_HASH_BYTES, RECOVERY_SCRYPT_PARAMS, (err, derivedKey) => {
      if (err) {
        reject(err);
      } else {
        resolve(derivedKey);
      }
    });
  });
}

async function verifyRecoveryCodeHashAsync(
  normalizedCode: string,
  salt: string,
  expectedHex: string,
): Promise<boolean> {
  const actual = await hashRecoveryCodeAsync(normalizedCode, salt);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function getRecoveryCodeCounts(
  db: DatabaseSync,
  userId: string,
): { remaining: number; total: number; generatedAt: string | null } {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN used_at IS NULL THEN 1 ELSE 0 END) AS remaining,
              MAX(created_at) AS generatedAt
         FROM recovery_codes
        WHERE user_id = ?`,
    )
    .get(userId) as { total: number; remaining: number | null; generatedAt: number | null } | undefined;
  const total = Number(row?.total ?? 0);
  const remaining = Number(row?.remaining ?? 0);
  const generatedAt = row?.generatedAt != null ? new Date(row.generatedAt).toISOString() : null;
  return { remaining, total, generatedAt };
}

/**
 * Generates 8 unique single-use recovery codes (XXXXX-XXXXX), invalidating any prior codes for
 * this account. Only salted scrypt hashes are persisted; plaintext is returned once to the caller.
 */
export function regenerateRecoveryCodes(
  db: DatabaseSync,
  userId: string,
  now: number,
): GeneratedRecoveryCodes {
  const rawSet = new Set<string>();
  while (rawSet.size < RECOVERY_CODE_COUNT) {
    rawSet.add(newInviteCode());
  }
  const normalizedCodes = [...rawSet];
  const rows = normalizedCodes.map((code) => {
    const salt = randomBytes(16).toString('hex');
    const codeHash = hashRecoveryCode(code, salt).toString('hex');
    return { salt, codeHash };
  });

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
    const insert = db.prepare(
      'INSERT INTO recovery_codes (user_id, salt, code_hash, created_at) VALUES (?, ?, ?, ?)',
    );
    for (const row of rows) {
      insert.run(userId, row.salt, row.codeHash, now);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return {
    codes: normalizedCodes.map(formatRecoveryCode),
    remaining: RECOVERY_CODE_COUNT,
    generatedAt: new Date(now).toISOString(),
  };
}

export interface VerifiedRecoveryCode {
  recoveryCodeId: number;
  userId: string;
  displayName: string;
  /** Number of unused recovery codes that will remain once this code is consumed. */
  remainingAfterUse: number;
}

/**
 * Validates one unused recovery code for a non-banned member matching `displayName`
 * (case-insensitive) without marking it used. Candidate rows are read outside any SQLite
 * transaction and verified with asynchronous scrypt so SQLite writes are never blocked.
 */
export async function verifyRecoveryCode(
  db: DatabaseSync,
  displayName: string,
  rawCode: string,
): Promise<VerifiedRecoveryCode | null> {
  const normalized = normalizeRecoveryCode(rawCode);
  if (!normalized) {
    return null;
  }
  const trimmedName = displayName.trim();
  if (trimmedName.length === 0) {
    return null;
  }

  const candidates = db
    .prepare(
      `SELECT rc.id, rc.user_id AS userId, u.display_name AS displayName, rc.salt, rc.code_hash AS codeHash
         FROM recovery_codes rc
         JOIN users u ON u.id = rc.user_id
        WHERE LOWER(TRIM(u.display_name)) = LOWER(?)
          AND u.banned_at IS NULL
          AND rc.used_at IS NULL`,
    )
    .all(trimmedName) as Array<{
    id: number;
    userId: string;
    displayName: string;
    salt: string;
    codeHash: string;
  }>;

  if (candidates.length === 0) {
    // Perform one dummy scrypt derivation so unknown display names do not short-circuit immediately.
    await hashRecoveryCodeAsync(normalized, DUMMY_RECOVERY_SALT);
    return null;
  }

  let matched: { id: number; userId: string; displayName: string } | null = null;
  for (const candidate of candidates) {
    if (await verifyRecoveryCodeHashAsync(normalized, candidate.salt, candidate.codeHash)) {
      matched = { id: candidate.id, userId: candidate.userId, displayName: candidate.displayName };
    }
  }

  if (!matched) {
    return null;
  }

  const unusedForUser = candidates.filter((candidate) => candidate.userId === matched.userId).length;
  return {
    recoveryCodeId: matched.id,
    userId: matched.userId,
    displayName: matched.displayName,
    remainingAfterUse: Math.max(0, unusedForUser - 1),
  };
}

export interface CompleteRecoveryInput {
  userId: string;
  recoveryCodeId: number;
  credential: Omit<StoredCredential, 'userId'>;
  label: string;
}

export type CompleteRecoveryResult =
  | { ok: true }
  | { ok: false; reason: 'banned' | 'code_used' | 'credential_exists' };

/**
 * Atomically marks the recovery code as used and enrolls the replacement passkey in one short
 * `BEGIN IMMEDIATE` transaction, preventing concurrent recoveries from redeeming the same code.
 */
export function completeRecovery(
  db: DatabaseSync,
  input: CompleteRecoveryInput,
  now: number,
): CompleteRecoveryResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const activeUser = db
      .prepare('SELECT 1 FROM users WHERE id = ? AND banned_at IS NULL')
      .get(input.userId);
    if (!activeUser) {
      db.exec('ROLLBACK');
      return { ok: false, reason: 'banned' };
    }

    const existingCredential = db
      .prepare('SELECT 1 FROM credentials WHERE id = ?')
      .get(input.credential.id);
    if (existingCredential) {
      db.exec('ROLLBACK');
      return { ok: false, reason: 'credential_exists' };
    }

    const updated = db
      .prepare('UPDATE recovery_codes SET used_at = ? WHERE id = ? AND user_id = ? AND used_at IS NULL')
      .run(now, input.recoveryCodeId, input.userId);
    if (Number(updated.changes) !== 1) {
      db.exec('ROLLBACK');
      return { ok: false, reason: 'code_used' };
    }

    db.prepare(
      `INSERT INTO credentials (id, user_id, public_key, counter, transports, label, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.credential.id,
      input.userId,
      input.credential.publicKey,
      input.credential.counter,
      JSON.stringify(input.credential.transports),
      input.label,
      now,
    );

    db.exec('COMMIT');
    return { ok: true };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// ---------- sessions ----------

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface SessionInfo {
  userId: string;
  credentialId: string | null;
  createdAt: number;
  reauthenticatedAt: number;
}

export function createSession(
  db: DatabaseSync,
  userId: string,
  now: number,
  credentialId: string | null = null,
): string {
  const token = randomBytes(32).toString('base64url');
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, credential_id, created_at, reauthenticated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(hashToken(token), userId, credentialId, now, now, now + SESSION_TTL_MS);
  return token;
}

/** Full session info for a session token, or null if missing, expired or banned. */
export function getSessionInfo(db: DatabaseSync, token: string | undefined, now: number): SessionInfo | null {
  if (!token || token.length > 128) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT s.user_id AS userId, s.credential_id AS credentialId,
              s.created_at AS createdAt, s.reauthenticated_at AS reauthenticatedAt
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.banned_at IS NULL`,
    )
    .get(hashToken(token), now) as
    | { userId: string; credentialId: string | null; createdAt: number; reauthenticatedAt: number | null }
    | undefined;
  if (!row) {
    return null;
  }
  return {
    userId: row.userId,
    credentialId: row.credentialId,
    createdAt: Number(row.createdAt),
    reauthenticatedAt: Number(row.reauthenticatedAt ?? row.createdAt),
  };
}

/** The signed-in user for a session token, or null if missing, expired or banned. */
export function userForSession(db: DatabaseSync, token: string | undefined, now: number): string | null {
  return getSessionInfo(db, token, now)?.userId ?? null;
}

export function touchSessionReauth(db: DatabaseSync, token: string | undefined, now: number): void {
  if (token) {
    db.prepare('UPDATE sessions SET reauthenticated_at = ? WHERE token_hash = ?').run(now, hashToken(token));
  }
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

/** Bans everyone who joined through a group invite code and signs them out. Returns how many. */
export function banGroupMembers(db: DatabaseSync, code: string, now: number): number {
  const normalized = normalizeInviteCode(code);
  if (!normalized) {
    return 0;
  }
  const rows = db
    .prepare('SELECT id FROM users WHERE invite_group = ?')
    .all(normalized) as Array<{ id: string }>;
  let banned = 0;
  for (const row of rows) {
    if (banUser(db, row.id, now)) {
      banned += 1;
    }
  }
  return banned;
}
