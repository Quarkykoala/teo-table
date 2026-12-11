/**
 * Email verification for self-serve signup: syntax + disposable domain checks,
 * time-limited 6-digit codes and magic links, and single-use signup tokens.
 *
 * Raw email addresses are never stored in SQLite and never returned by APIs.
 */

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Result } from './validation.ts';

export const VERIFICATION_CODE_TTL_MS = 15 * 60_000;
export const SIGNUP_TOKEN_TTL_MS = 15 * 60_000;
export const MAX_VERIFICATION_ATTEMPTS = 5;

const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Curated set of common disposable / throwaway email domains. */
export const DISPOSABLE_EMAIL_DOMAINS = new Set<string>([
  '10minutemail.com',
  '10minutemail.net',
  '10minmail.com',
  '20minutemail.com',
  '33mail.com',
  'anonbox.net',
  'binkmail.com',
  'burnermail.io',
  'crazymailing.com',
  'discard.email',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'fakemail.net',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxbear.com',
  'incognitomail.com',
  'jetable.org',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailinator.net',
  'mailinator.org',
  'mailinator2.com',
  'mailnesia.com',
  'mailnull.com',
  'mintemail.com',
  'mohmal.com',
  'mytemp.email',
  'nada.email',
  'pokemail.net',
  'sharklasers.com',
  'spam4.me',
  'spambox.us',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempinbox.com',
  'tempmail.com',
  'tempmail.net',
  'tempmailo.com',
  'tempr.email',
  'throwaway.email',
  'throwawaymail.com',
  'tmpmail.net',
  'tmpmail.org',
  'trashmail.com',
  'trashmail.de',
  'trashmail.me',
  'trashmail.net',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

export interface VerificationEmailMessage {
  to: string;
  code: string;
  magicLink: string;
  expiresInMinutes: number;
}

export interface EmailSender {
  sendVerificationEmail(message: VerificationEmailMessage): Promise<void>;
}

/**
 * Default email sender: uses Resend when RESEND_API_KEY is configured, otherwise logs
 * the verification code and magic link to the server console for local development.
 */
export const defaultEmailSender: EmailSender = {
  async sendVerificationEmail(message: VerificationEmailMessage): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.EMAIL_FROM?.trim() || 'TwoTable <noreply@curiousdates.com>';
    if (apiKey) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: `Your TwoTable verification code: ${message.code}`,
          text: [
            `Your TwoTable verification code is: ${message.code}`,
            '',
            `Or open this link to verify your email: ${message.magicLink}`,
            '',
            `This code expires in ${message.expiresInMinutes} minutes. If you did not request it, you can ignore this email.`,
          ].join('\n'),
        }),
      });
      if (!response.ok) {
        throw new Error(`Email delivery failed (${response.status}).`);
      }
      return;
    }

    if (process.env.NODE_ENV !== 'test') {
      console.log(
        `[TwoTable email verification] code=${message.code} magicLink=${message.magicLink} (expires in ${message.expiresInMinutes}m)`,
      );
    }
  },
};

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function hashesEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export function hashEmail(normalizedEmail: string): string {
  return sha256Hex(normalizedEmail);
}

export function isDisposableEmailDomain(domain: string): boolean {
  const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) {
    return false;
  }
  if (DISPOSABLE_EMAIL_DOMAINS.has(normalized)) {
    return true;
  }
  const parts = normalized.split('.');
  for (let i = 1; i < parts.length - 1; i += 1) {
    const parent = parts.slice(i).join('.');
    if (DISPOSABLE_EMAIL_DOMAINS.has(parent)) {
      return true;
    }
  }
  return false;
}

export function validateEmail(raw: unknown): Result<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  const atIndex = email.lastIndexOf('@');
  const domain = email.slice(atIndex + 1);
  if (domain.includes('..') || domain.startsWith('.') || domain.endsWith('.')) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (isDisposableEmailDomain(domain)) {
    return {
      ok: false,
      error: 'Please use a permanent email address. Disposable email domains are not allowed.',
    };
  }
  return { ok: true, value: email };
}

export function emailAlreadyRegistered(db: DatabaseSync, emailHash: string): boolean {
  const row = db.prepare('SELECT 1 AS found FROM users WHERE email_hash = ? LIMIT 1').get(emailHash);
  return row !== undefined;
}

export interface CreatedVerification {
  verificationId: string;
  code: string;
  magicToken: string;
  expiresAt: number;
}

export function createEmailVerification(
  db: DatabaseSync,
  emailHash: string,
  now: number,
): CreatedVerification {
  // Opportunistically clean up expired unused rows.
  db.prepare('DELETE FROM email_verifications WHERE expires_at <= ? AND verified_at IS NULL').run(now);

  const verificationId = randomBytes(18).toString('base64url');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const magicToken = randomBytes(32).toString('base64url');
  const expiresAt = now + VERIFICATION_CODE_TTL_MS;

  db.prepare(
    `INSERT INTO email_verifications (id, email_hash, code_hash, magic_token_hash, attempts, created_at, expires_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`,
  ).run(verificationId, emailHash, sha256Hex(code), sha256Hex(magicToken), now, expiresAt);

  return { verificationId, code, magicToken, expiresAt };
}

interface VerificationRow {
  id: string;
  email_hash: string;
  code_hash: string;
  attempts: number;
  expires_at: number;
  verified_at: number | null;
  used_at: number | null;
}

export interface VerifiedEmailResult {
  signupToken: string;
  expiresAt: number;
}

function issueSignupToken(db: DatabaseSync, verificationId: string, now: number): VerifiedEmailResult {
  const signupToken = randomBytes(32).toString('base64url');
  const expiresAt = now + SIGNUP_TOKEN_TTL_MS;
  db.prepare(
    `UPDATE email_verifications
        SET verified_at = ?, signup_token_hash = ?, signup_token_expires_at = ?
      WHERE id = ?`,
  ).run(now, sha256Hex(signupToken), expiresAt, verificationId);
  return { signupToken, expiresAt };
}

export function verifyEmailCode(
  db: DatabaseSync,
  verificationId: unknown,
  rawCode: unknown,
  now: number,
): Result<VerifiedEmailResult> {
  if (typeof verificationId !== 'string' || verificationId.trim().length === 0) {
    return { ok: false, error: 'Missing verification session. Request a new code.' };
  }
  if (typeof rawCode !== 'string') {
    return { ok: false, error: 'Enter the 6-digit verification code from your email.' };
  }
  const code = rawCode.trim().replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: 'Enter the 6-digit verification code from your email.' };
  }

  const row = db
    .prepare(
      `SELECT id, email_hash, code_hash, attempts, expires_at, verified_at, used_at
         FROM email_verifications
        WHERE id = ?`,
    )
    .get(verificationId) as unknown as VerificationRow | undefined;

  if (!row || row.used_at !== null || row.verified_at !== null) {
    return { ok: false, error: 'This verification code has expired or was already used. Request a new one.' };
  }
  if (row.expires_at <= now) {
    return { ok: false, error: 'This verification code has expired. Request a new one.' };
  }
  if (Number(row.attempts) >= MAX_VERIFICATION_ATTEMPTS) {
    return { ok: false, error: 'Too many incorrect attempts. Request a new verification code.' };
  }

  if (!hashesEqual(sha256Hex(code), row.code_hash)) {
    db.prepare('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return { ok: false, error: 'That verification code is not right. Check your email and try again.' };
  }

  return { ok: true, value: issueSignupToken(db, row.id, now) };
}

export function verifyEmailMagicToken(
  db: DatabaseSync,
  rawToken: unknown,
  now: number,
): Result<VerifiedEmailResult> {
  if (typeof rawToken !== 'string' || rawToken.trim().length < 16 || rawToken.trim().length > 200) {
    return { ok: false, error: 'This verification link is invalid or has expired. Request a new one.' };
  }

  const row = db
    .prepare(
      `SELECT id, email_hash, code_hash, attempts, expires_at, verified_at, used_at
         FROM email_verifications
        WHERE magic_token_hash = ?`,
    )
    .get(sha256Hex(rawToken.trim())) as unknown as VerificationRow | undefined;

  if (!row || row.used_at !== null || row.verified_at !== null) {
    return { ok: false, error: 'This verification link has expired or was already used. Request a new one.' };
  }
  if (row.expires_at <= now) {
    return { ok: false, error: 'This verification link has expired. Request a new one.' };
  }

  return { ok: true, value: issueSignupToken(db, row.id, now) };
}

export interface SignupTokenLookup {
  verificationId: string;
  emailHash: string;
  signupTokenHash: string;
}

export function lookupSignupToken(
  db: DatabaseSync,
  rawToken: unknown,
  now: number,
): SignupTokenLookup | null {
  if (typeof rawToken !== 'string' || rawToken.trim().length < 16 || rawToken.trim().length > 200) {
    return null;
  }
  const tokenHash = sha256Hex(rawToken.trim());
  const row = db
    .prepare(
      `SELECT id, email_hash AS emailHash, signup_token_expires_at AS expiresAt, used_at AS usedAt
         FROM email_verifications
        WHERE signup_token_hash = ?`,
    )
    .get(tokenHash) as
    | { id: string; emailHash: string; expiresAt: number | null; usedAt: number | null }
    | undefined;

  if (!row || row.usedAt !== null || row.expiresAt === null || Number(row.expiresAt) <= now) {
    return null;
  }
  return { verificationId: row.id, emailHash: row.emailHash, signupTokenHash: tokenHash };
}
