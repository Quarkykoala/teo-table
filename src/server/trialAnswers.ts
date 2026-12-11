/**
 * Guest trial answers: hold human-typed/spoken answers from uninvited visitors until
 * they either complete WebAuthn passkey registration (instant mode) or receive
 * moderator approval and redeem a single-use /join/:code link (review mode).
 */

import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  InviteTrialPreview,
  TrialAdmissionMode,
  TrialAnswerResponse,
  WallAnswer,
} from '../types.ts';
import {
  DEFAULT_INVITE_QUOTA,
  createRootInvites,
  type StoredCredential,
} from './accounts.ts';
import { authorName } from './users.ts';
import { inputMethodOf, isPromptHidden } from './wall.ts';

/** Instant-handoff registration tokens expire after 15 minutes. */
export const TRIAL_TOKEN_TTL_MS = 15 * 60_000;
/** Strict per-IP and per-device cooldown window: 1 trial submission per 24 hours. */
export const TRIAL_COOLDOWN_MS = 24 * 60 * 60_000;

export interface TrialEmailMessage {
  to: string;
  displayName: string;
  joinUrl: string;
  promptText: string;
}

export type TrialEmailSender = (message: TrialEmailMessage) => void | Promise<void>;

export interface CreateTrialAnswerInput {
  promptId: number;
  text: string;
  displayName: string;
  anonymous: boolean;
  composeMs: number;
  keystrokes: number;
  spokenMs: number;
  spokenChars: number;
  email: string | null;
  mode: TrialAdmissionMode;
  ipHash: string | null;
  deviceHash: string | null;
}

export interface PendingTrialRecord {
  id: number;
  promptId: number;
  text: string;
  displayName: string;
  anonymous: boolean;
  composeMs: number;
  keystrokes: number;
  spokenMs: number;
  spokenChars: number;
}

export interface PendingReviewTrial {
  id: number;
  promptId: number;
  promptText: string;
  displayName: string;
  anonymous: boolean;
  text: string;
  email: string | null;
  composeMs: number;
  keystrokes: number;
  spokenMs: number;
  createdAt: number;
}

export interface ApprovedTrialResult {
  trialId: number;
  inviteCode: string;
  joinUrl: string;
  email: string | null;
  displayName: string;
  promptText: string;
}

export interface RegisterWithTrialInput {
  userId: string;
  displayName: string;
  trialAnswerId: number;
  credential: Omit<StoredCredential, 'userId'>;
}

export interface PublishedTrialResult {
  answer: WallAnswer;
  promptId: number;
}

export function parseTrialAdmissionMode(raw: string | undefined): TrialAdmissionMode {
  return raw?.trim().toLowerCase() === 'review' ? 'review' : 'instant';
}

export function hashValue(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function createTrialAnswer(
  db: DatabaseSync,
  input: CreateTrialAnswerInput,
  now: number,
): TrialAnswerResponse | null {
  const prompt = db.prepare('SELECT id FROM prompts WHERE id = ?').get(input.promptId);
  if (!prompt || isPromptHidden(db, input.promptId)) {
    return null;
  }

  if (input.mode === 'instant') {
    const registrationToken = randomBytes(32).toString('base64url');
    const expiresAt = now + TRIAL_TOKEN_TTL_MS;
    const result = db
      .prepare(
        `INSERT INTO trial_answers (
           prompt_id, text, display_name, anonymous,
           compose_ms, keystrokes, spoken_ms, spoken_chars,
           email, status, registration_token_hash, registration_expires_at,
           ip_hash, device_hash, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_passkey', ?, ?, ?, ?, ?)`,
      )
      .run(
        input.promptId,
        input.text,
        input.displayName,
        input.anonymous ? 1 : 0,
        input.composeMs,
        input.keystrokes,
        input.spokenMs,
        input.spokenChars,
        input.email,
        hashValue(registrationToken),
        expiresAt,
        input.ipHash,
        input.deviceHash,
        now,
      );

    return {
      mode: 'instant',
      trialId: Number(result.lastInsertRowid),
      registrationToken,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  const result = db
    .prepare(
      `INSERT INTO trial_answers (
         prompt_id, text, display_name, anonymous,
         compose_ms, keystrokes, spoken_ms, spoken_chars,
         email, status, ip_hash, device_hash, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?, ?, ?)`,
    )
    .run(
      input.promptId,
      input.text,
      input.displayName,
      input.anonymous ? 1 : 0,
      input.composeMs,
      input.keystrokes,
      input.spokenMs,
      input.spokenChars,
      input.email,
      input.ipHash,
      input.deviceHash,
      now,
    );

  return {
    mode: 'review',
    trialId: Number(result.lastInsertRowid),
    message:
      'Your answer is waiting for review. Once approved, we will send you a single-use link to create your passkey and publish it.',
  };
}

export function lookupPendingTrialByToken(
  db: DatabaseSync,
  rawToken: unknown,
  now: number,
): PendingTrialRecord | null {
  if (typeof rawToken !== 'string' || rawToken.length < 16 || rawToken.length > 256) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT id, prompt_id AS promptId, text, display_name AS displayName, anonymous,
              compose_ms AS composeMs, keystrokes, spoken_ms AS spokenMs, spoken_chars AS spokenChars
         FROM trial_answers
        WHERE registration_token_hash = ?
          AND status = 'pending_passkey'
          AND registration_expires_at > ?`,
    )
    .get(hashValue(rawToken), now) as
    | {
        id: number;
        promptId: number;
        text: string;
        displayName: string;
        anonymous: number;
        composeMs: number;
        keystrokes: number;
        spokenMs: number;
        spokenChars: number;
      }
    | undefined;

  if (!row || isPromptHidden(db, row.promptId)) {
    return null;
  }

  return {
    id: Number(row.id),
    promptId: Number(row.promptId),
    text: row.text,
    displayName: row.displayName,
    anonymous: row.anonymous === 1,
    composeMs: Number(row.composeMs),
    keystrokes: Number(row.keystrokes),
    spokenMs: Number(row.spokenMs),
    spokenChars: Number(row.spokenChars),
  };
}

export function lookupTrialForInvite(
  db: DatabaseSync,
  inviteCode: string,
): InviteTrialPreview | undefined {
  const row = db
    .prepare(
      `SELECT t.prompt_id AS promptId, p.text AS promptText, t.display_name AS displayName, t.text
         FROM trial_answers t
         JOIN prompts p ON p.id = t.prompt_id
        WHERE t.invite_code = ? AND t.status = 'approved'`,
    )
    .get(inviteCode) as
    | { promptId: number; promptText: string; displayName: string; text: string }
    | undefined;

  if (!row) {
    return undefined;
  }
  return {
    promptId: Number(row.promptId),
    promptText: row.promptText,
    displayName: row.displayName,
    text: row.text,
  };
}

/**
 * Atomically creates the member account + passkey credential AND publishes their
 * trial answer onto the target prompt in one SQLite transaction.
 */
export function registerAccountWithTrial(
  db: DatabaseSync,
  input: RegisterWithTrialInput,
  now: number,
): PublishedTrialResult | null {
  db.exec('BEGIN IMMEDIATE');
  try {
    const trial = db
      .prepare(
        `SELECT id, prompt_id AS promptId, text, anonymous,
                compose_ms AS composeMs, keystrokes, spoken_ms AS spokenMs, spoken_chars AS spokenChars
           FROM trial_answers
          WHERE id = ?
            AND status = 'pending_passkey'
            AND registration_expires_at > ?`,
      )
      .get(input.trialAnswerId, now) as
      | {
          id: number;
          promptId: number;
          text: string;
          anonymous: number;
          composeMs: number;
          keystrokes: number;
          spokenMs: number;
          spokenChars: number;
        }
      | undefined;

    if (!trial || isPromptHidden(db, Number(trial.promptId))) {
      db.exec('ROLLBACK');
      return null;
    }

    db.prepare(
      `INSERT INTO users (id, display_name, created_at, invited_by, invite_quota) VALUES (?, ?, ?, NULL, ?)
       ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name`,
    ).run(input.userId, input.displayName, now, DEFAULT_INVITE_QUOTA);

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

    const inserted = db
      .prepare(
        `INSERT INTO answers (
           prompt_id, user_id, text, anonymous,
           compose_ms, keystrokes, spoken_ms, spoken_chars, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trial.promptId,
        input.userId,
        trial.text,
        trial.anonymous,
        trial.composeMs,
        trial.keystrokes,
        trial.spokenMs,
        trial.spokenChars,
        now,
      );

    const answerId = Number(inserted.lastInsertRowid);

    db.prepare(
      `UPDATE trial_answers
          SET status = 'published',
              registration_token_hash = NULL,
              published_answer_id = ?,
              published_user_id = ?,
              published_at = ?
        WHERE id = ?`,
    ).run(answerId, input.userId, now, trial.id);

    db.exec('COMMIT');

    const anonymous = trial.anonymous === 1;
    const answer: WallAnswer = {
      id: answerId,
      author: authorName(anonymous, input.displayName),
      anonymous,
      text: trial.text,
      createdAt: new Date(now).toISOString(),
      composeMs: Number(trial.composeMs),
      keystrokes: Number(trial.keystrokes),
      spokenMs: Number(trial.spokenMs),
      inputMethod: inputMethodOf(Number(trial.spokenChars), trial.text.length),
    };

    return { answer, promptId: Number(trial.promptId) };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function listPendingTrialAnswers(db: DatabaseSync): PendingReviewTrial[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.prompt_id AS promptId, p.text AS promptText, t.display_name AS displayName,
              t.anonymous, t.text, t.email, t.compose_ms AS composeMs, t.keystrokes,
              t.spoken_ms AS spokenMs, t.created_at AS createdAt
         FROM trial_answers t
         JOIN prompts p ON p.id = t.prompt_id
        WHERE t.status = 'pending_review'
        ORDER BY t.created_at ASC, t.id ASC`,
    )
    .all() as Array<{
    id: number;
    promptId: number;
    promptText: string;
    displayName: string;
    anonymous: number;
    text: string;
    email: string | null;
    composeMs: number;
    keystrokes: number;
    spokenMs: number;
    createdAt: number;
  }>;

  return rows.map((row) => ({
    id: Number(row.id),
    promptId: Number(row.promptId),
    promptText: row.promptText,
    displayName: row.displayName,
    anonymous: row.anonymous === 1,
    text: row.text,
    email: row.email,
    composeMs: Number(row.composeMs),
    keystrokes: Number(row.keystrokes),
    spokenMs: Number(row.spokenMs),
    createdAt: Number(row.createdAt),
  }));
}

/**
 * Approves a pending_review trial answer: creates a single-use /join/:code invite,
 * links it to the trial answer, and dispatches an approval email via sendEmail if provided.
 */
export async function approveTrialAnswer(
  db: DatabaseSync,
  trialId: number,
  now: number,
  origin: string,
  sendEmail?: TrialEmailSender,
): Promise<ApprovedTrialResult | null> {
  let approved: ApprovedTrialResult | null = null;
  const cleanOrigin = origin.replace(/\/+$/, '');

  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare(
        `SELECT t.id, t.display_name AS displayName, t.email, p.text AS promptText
           FROM trial_answers t
           JOIN prompts p ON p.id = t.prompt_id
          WHERE t.id = ? AND t.status = 'pending_review'`,
      )
      .get(trialId) as
      | { id: number; displayName: string; email: string | null; promptText: string }
      | undefined;

    if (!row) {
      db.exec('ROLLBACK');
      return null;
    }

    const [inviteCode] = createRootInvites(db, 1, now);
    db.prepare(
      `UPDATE trial_answers
          SET status = 'approved', invite_code = ?, reviewed_at = ?
        WHERE id = ?`,
    ).run(inviteCode, now, trialId);

    db.exec('COMMIT');

    approved = {
      trialId: Number(row.id),
      inviteCode,
      joinUrl: `${cleanOrigin}/join/${inviteCode}`,
      email: row.email,
      displayName: row.displayName,
      promptText: row.promptText,
    };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  if (approved && approved.email && sendEmail) {
    await sendEmail({
      to: approved.email,
      displayName: approved.displayName,
      joinUrl: approved.joinUrl,
      promptText: approved.promptText,
    });
  }

  return approved;
}

export function rejectTrialAnswer(db: DatabaseSync, trialId: number, now: number): boolean {
  const result = db
    .prepare(
      `UPDATE trial_answers
          SET status = 'rejected', reviewed_at = ?
        WHERE id = ? AND status = 'pending_review'`,
    )
    .run(now, trialId);
  return Number(result.changes) > 0;
}
