/**
 * Email waitlist queue, at-rest encryption, suppression, and automated drip invite dispatcher.
 *
 * Emails are normalized to lowercase, hashed for deduplication and suppression lookups, and
 * encrypted with AES-256-GCM at rest when WAITLIST_ENCRYPTION_KEY is configured.
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { createWaitlistInvite } from './accounts.ts';
import type { EmailSender } from './email.ts';

export type WaitlistStatus = 'pending' | 'invited' | 'joined' | 'expired';
export type SuppressionReason = 'unsubscribe' | 'bounce' | 'manual';

export const DEFAULT_DRIP_BATCH_SIZE = 5;
export const DEFAULT_DRIP_INTERVAL_MINUTES = 60;
export const DEFAULT_DRIP_MIN_WAIT_HOURS = 12;
export const DEFAULT_DRIP_DAILY_CAP = 25;
export const DEFAULT_INVITE_EXPIRY_DAYS = 14;
const MS_PER_HOUR = 60 * 60_000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export interface WaitlistCryptoOptions {
  encryptionKey?: string;
}

export interface WaitlistEntryInput {
  email: string;
  note?: string | null;
}

export interface WaitlistJoinOutcome {
  /** Whether a new queue row was inserted. Never exposed directly to HTTP clients. */
  inserted: boolean;
  suppressed: boolean;
}

export interface WaitlistDripOptions extends WaitlistCryptoOptions {
  batchSize: number;
  appOrigin: string;
  emailSender: EmailSender;
  now?: number;
  inviteExpiryMs?: number;
  minWaitMs?: number;
  dailyCap?: number;
}

export interface WaitlistEstimateOptions {
  minWaitMs?: number;
  dailyCap?: number;
}

export interface WaitlistDripResult {
  expiredCount: number;
  attemptedCount: number;
  invitedCount: number;
  bouncedCount: number;
  failedCount: number;
  invitedCodes: string[];
}

export interface WaitlistSummary {
  pending: number;
  invited: number;
  joined: number;
  expired: number;
  suppressed: number;
}

function deriveKey(rawKey: string): Buffer {
  return createHash('sha256').update(rawKey, 'utf8').digest();
}

export function normalizeWaitlistEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashWaitlistEmail(email: string, encryptionKey?: string): string {
  const normalized = normalizeWaitlistEmail(email);
  if (encryptionKey && encryptionKey.length > 0) {
    return createHmac('sha256', deriveKey(encryptionKey)).update(normalized, 'utf8').digest('hex');
  }
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

export function encryptWaitlistEmail(email: string, encryptionKey?: string): string {
  const normalized = normalizeWaitlistEmail(email);
  if (!encryptionKey || encryptionKey.length === 0) {
    return `plain:${normalized}`;
  }
  const key = deriveKey(encryptionKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(normalized, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptWaitlistEmail(stored: string, encryptionKey?: string): string {
  if (stored.startsWith('plain:')) {
    return stored.slice('plain:'.length);
  }
  if (!stored.startsWith('enc:v1:')) {
    throw new Error('Unsupported waitlist email storage format.');
  }
  if (!encryptionKey || encryptionKey.length === 0) {
    throw new Error('WAITLIST_ENCRYPTION_KEY is required to decrypt waitlist emails.');
  }
  const parts = stored.split(':');
  if (parts.length !== 5) {
    throw new Error('Malformed encrypted waitlist email.');
  }
  const [, , ivRaw, tagRaw, dataRaw] = parts;
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(encryptionKey), Buffer.from(ivRaw, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(dataRaw, 'base64url')), decipher.final()]);
  return plaintext.toString('utf8');
}

export function isWaitlistEmailSuppressed(db: DatabaseSync, emailHash: string): boolean {
  const row = db.prepare('SELECT 1 FROM waitlist_suppressions WHERE email_hash = ?').get(emailHash);
  return row !== undefined;
}

/**
 * Adds a normalized email to the waitlist if it is not already queued or suppressed.
 * Deduplicates silently so callers can always return an enumeration-safe response.
 */
export function enqueueWaitlist(
  db: DatabaseSync,
  input: WaitlistEntryInput,
  now = Date.now(),
  options: WaitlistCryptoOptions = {},
): WaitlistJoinOutcome {
  const normalized = normalizeWaitlistEmail(input.email);
  const emailHash = hashWaitlistEmail(normalized, options.encryptionKey);

  // Suppressions made before an encryption key was set are stored under the unkeyed hash.
  if (isWaitlistEmailSuppressed(db, emailHash) || isWaitlistEmailSuppressed(db, hashWaitlistEmail(normalized))) {
    return { inserted: false, suppressed: true };
  }

  const existing = db.prepare('SELECT id FROM waitlist_entries WHERE email_hash = ?').get(emailHash);
  if (existing) {
    return { inserted: false, suppressed: false };
  }

  const encrypted = encryptWaitlistEmail(normalized, options.encryptionKey);
  const unsubscribeToken = randomBytes(24).toString('base64url');
  const note = input.note ?? null;

  db.prepare(
    `INSERT OR IGNORE INTO waitlist_entries
       (email_hash, email_encrypted, note, status, unsubscribe_token, created_at, updated_at)
     VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
  ).run(emailHash, encrypted, note, unsubscribeToken, now, now);

  return { inserted: true, suppressed: false };
}

export function suppressWaitlistHash(
  db: DatabaseSync,
  emailHash: string,
  reason: SuppressionReason,
  now = Date.now(),
): boolean {
  db.prepare(
    `INSERT INTO waitlist_suppressions (email_hash, reason, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(email_hash) DO UPDATE SET reason = excluded.reason`,
  ).run(emailHash, reason, now);

  const updated = db
    .prepare(
      `UPDATE waitlist_entries
          SET suppressed_at = COALESCE(suppressed_at, ?),
              suppression_reason = ?,
              updated_at = ?
        WHERE email_hash = ?`,
    )
    .run(now, reason, now, emailHash);

  return Number(updated.changes) > 0;
}

export function suppressWaitlistByEmail(
  db: DatabaseSync,
  email: string,
  reason: SuppressionReason,
  now = Date.now(),
  options: WaitlistCryptoOptions = {},
): boolean {
  const emailHash = hashWaitlistEmail(email, options.encryptionKey);
  return suppressWaitlistHash(db, emailHash, reason, now);
}

export function suppressWaitlistByToken(db: DatabaseSync, token: string, now = Date.now()): boolean {
  if (!token || token.length > 128) {
    return false;
  }
  const row = db
    .prepare('SELECT email_hash AS emailHash FROM waitlist_entries WHERE unsubscribe_token = ?')
    .get(token) as { emailHash: string } | undefined;
  if (!row) {
    return false;
  }
  suppressWaitlistHash(db, row.emailHash, 'unsubscribe', now);
  return true;
}

/** Entries are blanked, not deleted, so the queue counts stay right. */
const SCRUB_ENTRY = "email_hash = 'erased:' || id, email_encrypted = '', note = NULL";
export const WAITLIST_DONE_RETENTION_MS = 30 * MS_PER_DAY;
export const WAITLIST_PENDING_RETENTION_MS = 365 * MS_PER_DAY;

/** Forgets the address and note of a member who is deleting their account. */
export function scrubWaitlistEntriesOfUser(db: DatabaseSync, userId: string, now: number): void {
  db.prepare(
    `UPDATE waitlist_entries SET ${SCRUB_ENTRY}, joined_user_id = NULL, updated_at = ? WHERE joined_user_id = ?`,
  ).run(now, userId);
}

/**
 * Forgets addresses that are no longer needed: 30 days after someone joined, let their invite
 * expire or unsubscribed, and after 12 months for everyone else. Unsubscribed addresses stay
 * suppressed through the one-way hash in waitlist_suppressions.
 */
export function scrubOldWaitlistEntries(db: DatabaseSync, now: number): number {
  expireStaleWaitlistInvites(db, now);
  const done = now - WAITLIST_DONE_RETENTION_MS;
  const old = now - WAITLIST_PENDING_RETENTION_MS;
  const removed = db.prepare("DELETE FROM waitlist_entries WHERE status = 'pending' AND created_at <= ?").run(old);
  const scrubbed = db
    .prepare(
      `UPDATE waitlist_entries SET ${SCRUB_ENTRY}, updated_at = ?
        WHERE email_encrypted <> ''
          AND (joined_at <= ? OR expired_at <= ? OR suppressed_at <= ? OR created_at <= ?)`,
    )
    .run(now, done, done, done, old);
  return Number(removed.changes) + Number(scrubbed.changes);
}

/**
 * Encrypts addresses stored before WAITLIST_ENCRYPTION_KEY was set, and moves their hashes to the
 * keyed form so duplicates and unsubscribes still match. Safe to run on every start.
 */
export function encryptPlainWaitlistEntries(db: DatabaseSync, encryptionKey: string | undefined): number {
  if (!encryptionKey) {
    return 0;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const rows = db
      .prepare(
        "SELECT id, email_hash AS hash, email_encrypted AS stored FROM waitlist_entries WHERE email_encrypted LIKE 'plain:%'",
      )
      .all() as Array<{ id: number; hash: string; stored: string }>;
    for (const row of rows) {
      const email = decryptWaitlistEmail(row.stored);
      const hash = hashWaitlistEmail(email, encryptionKey);
      db.prepare(
        `INSERT OR IGNORE INTO waitlist_suppressions (email_hash, reason, created_at)
         SELECT ?, reason, created_at FROM waitlist_suppressions WHERE email_hash = ?`,
      ).run(hash, row.hash);
      db.prepare('DELETE FROM waitlist_suppressions WHERE email_hash = ?').run(row.hash);
      if (db.prepare('SELECT 1 FROM waitlist_entries WHERE email_hash = ?').get(hash)) {
        // The same person signed up again after the key was set; keep that entry only.
        db.prepare(`UPDATE waitlist_entries SET ${SCRUB_ENTRY}, status = 'expired' WHERE id = ?`).run(row.id);
        continue;
      }
      db.prepare('UPDATE waitlist_entries SET email_hash = ?, email_encrypted = ? WHERE id = ?').run(
        hash,
        encryptWaitlistEmail(email, encryptionKey),
        row.id,
      );
    }
    db.exec('COMMIT');
    return rows.length;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Transitions invited waitlist entries whose single-use invite was never redeemed past its
 * expiry timestamp to `expired`.
 */
export function expireStaleWaitlistInvites(db: DatabaseSync, now = Date.now()): number {
  const result = db
    .prepare(
      `UPDATE waitlist_entries
          SET status = 'expired', expired_at = ?, updated_at = ?
        WHERE status = 'invited'
          AND invite_code IN (
            SELECT code FROM invites
             WHERE used_by IS NULL
               AND expires_at IS NOT NULL
               AND expires_at <= ?
          )`,
    )
    .run(now, now, now);
  return Number(result.changes);
}

/**
 * Selects the oldest pending, non-suppressed waitlist entries, mints standard single-use
 * 10-character invite codes, and sends `/join/:code` links through the configured email sender.
 */
export async function dispatchWaitlistDrip(
  db: DatabaseSync,
  options: WaitlistDripOptions,
): Promise<WaitlistDripResult> {
  const now = options.now ?? Date.now();
  const batchSize = Math.max(0, Math.floor(options.batchSize));
  const inviteExpiryMs = options.inviteExpiryMs ?? DEFAULT_INVITE_EXPIRY_DAYS * MS_PER_DAY;
  const origin = options.appOrigin.replace(/\/+$/, '');

  const expiredCount = expireStaleWaitlistInvites(db, now);

  if (batchSize === 0) {
    return {
      expiredCount,
      attemptedCount: 0,
      invitedCount: 0,
      bouncedCount: 0,
      failedCount: 0,
      invitedCodes: [],
    };
  }

  let eligibleLimit = batchSize;
  if (options.dailyCap !== undefined) {
    const dailyCap = Math.max(0, Math.floor(options.dailyCap));
    const sentRow = db
      .prepare(
        `SELECT COUNT(*) AS n
           FROM waitlist_entries
          WHERE invited_at IS NOT NULL
            AND invited_at > ?`,
      )
      .get(now - MS_PER_DAY) as { n: number } | undefined;
    const sentInLastDay = Number(sentRow?.n ?? 0);
    eligibleLimit = Math.min(eligibleLimit, Math.max(0, dailyCap - sentInLastDay));
  }

  if (eligibleLimit === 0) {
    return {
      expiredCount,
      attemptedCount: 0,
      invitedCount: 0,
      bouncedCount: 0,
      failedCount: 0,
      invitedCodes: [],
    };
  }

  const minWaitMs = options.minWaitMs === undefined ? undefined : Math.max(0, options.minWaitMs);
  const candidateParams: number[] = [];
  let minWaitCondition = '';
  if (minWaitMs !== undefined) {
    minWaitCondition = 'AND w.created_at <= ?';
    candidateParams.push(now - minWaitMs);
  }
  candidateParams.push(eligibleLimit);

  const candidates = db
    .prepare(
      `SELECT w.id, w.email_hash AS emailHash, w.email_encrypted AS emailEncrypted,
              w.unsubscribe_token AS unsubscribeToken
         FROM waitlist_entries w
        WHERE w.status = 'pending'
          AND w.suppressed_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM waitlist_suppressions s WHERE s.email_hash = w.email_hash
          )
          ${minWaitCondition}
        ORDER BY w.created_at ASC, w.id ASC
        LIMIT ?`,
    )
    .all(...candidateParams) as Array<{
    id: number;
    emailHash: string;
    emailEncrypted: string;
    unsubscribeToken: string;
  }>;

  let invitedCount = 0;
  let bouncedCount = 0;
  let failedCount = 0;
  const invitedCodes: string[] = [];

  for (const candidate of candidates) {
    let recipientEmail: string;
    try {
      recipientEmail = decryptWaitlistEmail(candidate.emailEncrypted, options.encryptionKey);
    } catch {
      failedCount += 1;
      continue;
    }

    const expiresAt = inviteExpiryMs > 0 ? now + inviteExpiryMs : null;
    const code = createWaitlistInvite(db, now, expiresAt);
    const inviteUrl = `${origin}/join/${code}`;
    const unsubscribeUrl = `${origin}/api/waitlist/unsubscribe?token=${encodeURIComponent(candidate.unsubscribeToken)}`;

    const sendResult = await options.emailSender.sendWaitlistInvite({
      to: recipientEmail,
      inviteUrl,
      inviteCode: code,
      unsubscribeUrl,
    });

    if (sendResult.ok) {
      db.prepare(
        `UPDATE waitlist_entries
            SET status = 'invited', invite_code = ?, invited_at = ?, updated_at = ?
          WHERE id = ?`,
      ).run(code, now, now, candidate.id);
      invitedCount += 1;
      invitedCodes.push(code);
    } else if (sendResult.bounced) {
      db.prepare('DELETE FROM invites WHERE code = ? AND used_by IS NULL').run(code);
      suppressWaitlistHash(db, candidate.emailHash, 'bounce', now);
      bouncedCount += 1;
    } else {
      db.prepare('DELETE FROM invites WHERE code = ? AND used_by IS NULL').run(code);
      failedCount += 1;
    }
  }

  return {
    expiredCount,
    attemptedCount: candidates.length,
    invitedCount,
    bouncedCount,
    failedCount,
    invitedCodes,
  };
}

export function getWaitlistSummary(db: DatabaseSync): WaitlistSummary {
  const rows = db
    .prepare(
      `SELECT status,
              COUNT(*) AS total,
              SUM(CASE WHEN suppressed_at IS NOT NULL THEN 1 ELSE 0 END) AS suppressed
         FROM waitlist_entries
        GROUP BY status`,
    )
    .all() as Array<{ status: string; total: number; suppressed: number }>;

  const summary: WaitlistSummary = { pending: 0, invited: 0, joined: 0, expired: 0, suppressed: 0 };
  for (const row of rows) {
    const total = Number(row.total ?? 0);
    const suppressed = Number(row.suppressed ?? 0);
    summary.suppressed += suppressed;
    const active = total - suppressed;
    if (row.status === 'pending') summary.pending = active;
    else if (row.status === 'invited') summary.invited = active;
    else if (row.status === 'joined') summary.joined = total;
    else if (row.status === 'expired') summary.expired = active;
  }
  return summary;
}

export function parseDripBatchSize(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_DRIP_BATCH_SIZE;
  }
  const value = Math.floor(Number(raw.trim()));
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : DEFAULT_DRIP_BATCH_SIZE;
}

export function parseDripIntervalMinutes(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_DRIP_INTERVAL_MINUTES;
  }
  const value = Math.floor(Number(raw.trim()));
  return Number.isFinite(value) && value >= 1 ? Math.min(30 * 24 * 60, value) : DEFAULT_DRIP_INTERVAL_MINUTES;
}

export function parseInviteExpiryDays(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_INVITE_EXPIRY_DAYS;
  }
  const value = Math.floor(Number(raw.trim()));
  return Number.isFinite(value) && value >= 1 ? Math.min(365, value) : DEFAULT_INVITE_EXPIRY_DAYS;
}

export function parseDripMinWaitHours(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_DRIP_MIN_WAIT_HOURS;
  }
  const value = Math.floor(Number(raw.trim()));
  return Number.isFinite(value) ? Math.min(168, Math.max(0, value)) : DEFAULT_DRIP_MIN_WAIT_HOURS;
}

export function parseDripDailyCap(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_DRIP_DAILY_CAP;
  }
  const value = Math.floor(Number(raw.trim()));
  return Number.isFinite(value) ? Math.min(500, Math.max(0, value)) : DEFAULT_DRIP_DAILY_CAP;
}

/**
 * Rough number of hours a new signup can expect to wait, based on the number of pending
 * entries ahead of them, the daily invite cap, and the minimum wait before eligibility.
 */
export function estimatedWaitHours(
  db: DatabaseSync,
  options: WaitlistEstimateOptions = {},
): number {
  const minWaitMs = Math.max(0, options.minWaitMs ?? DEFAULT_DRIP_MIN_WAIT_HOURS * MS_PER_HOUR);
  const dailyCap = Math.max(0, Math.floor(options.dailyCap ?? DEFAULT_DRIP_DAILY_CAP));
  if (dailyCap === 0) {
    return Number.POSITIVE_INFINITY;
  }
  const queueRow = db
    .prepare(
      `SELECT COUNT(*) AS n
         FROM waitlist_entries w
        WHERE w.status = 'pending'
          AND w.suppressed_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM waitlist_suppressions s WHERE s.email_hash = w.email_hash
          )`,
    )
    .get() as { n: number } | undefined;
  const queueLength = Number(queueRow?.n ?? 0);
  const batches = Math.ceil((queueLength + 1) / dailyCap);
  return minWaitMs / MS_PER_HOUR + (batches - 1) * 24;
}
