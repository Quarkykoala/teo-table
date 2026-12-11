/**
 * Email verification for self-serve signup and transactional email delivery for
 * waitlist drip invites.
 *
 * Raw email addresses for self-serve signup are never stored in SQLite and never returned by APIs.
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

export interface SignupEmailSender {
  sendVerificationEmail(message: VerificationEmailMessage): Promise<void>;
}

/**
 * Default email sender: uses Resend when RESEND_API_KEY is configured, otherwise logs
 * the verification code and magic link to the server console for local development.
 */
export const defaultSignupEmailSender: SignupEmailSender = {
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

// ---------- Waitlist drip invite email delivery ----------

export interface WaitlistInviteEmail {
  to: string;
  inviteUrl: string;
  inviteCode: string;
  unsubscribeUrl: string;
}

export type EmailSendResult =
  | { ok: true; messageId?: string }
  | { ok: false; bounced?: boolean; error: string };

export interface EmailSender {
  sendWaitlistInvite(email: WaitlistInviteEmail): Promise<EmailSendResult>;
}

function renderInviteContent(email: WaitlistInviteEmail): { subject: string; text: string; html: string } {
  const formattedCode = `${email.inviteCode.slice(0, 5)}-${email.inviteCode.slice(5)}`;
  const subject = 'Your seat at TwoTable is ready';
  const text = [
    'A seat opened up at TwoTable.',
    '',
    'Use your single-use invite link to choose a name and create a passkey:',
    email.inviteUrl,
    '',
    `Or enter this code on the homepage: ${formattedCode}`,
    '',
    'This link works once and is just for you.',
    '',
    `If you no longer want an invite, unsubscribe here: ${email.unsubscribeUrl}`,
  ].join('\n');

  const safeInviteUrl = escapeHtml(email.inviteUrl);
  const safeUnsubscribeUrl = escapeHtml(email.unsubscribeUrl);
  const safeCode = escapeHtml(formattedCode);

  const html = `<!doctype html>
<html lang="en">
  <body style="font-family: Georgia, serif; background:#F7F0E1; color:#22314F; padding:24px; line-height:1.6;">
    <div style="max-width:520px; margin:0 auto; background:#FCF8EF; border:1px solid #DFD1B4; border-radius:10px; padding:28px;">
      <p style="font-family:sans-serif; font-size:12px; color:#545F77; margin:0 0 12px;">TwoTable — Written by people. Read by people.</p>
      <h1 style="font-weight:400; font-size:26px; margin:0 0 14px;">A seat opened up at the table.</h1>
      <p style="font-family:sans-serif; font-size:15px; margin:0 0 20px;">Use your single-use invite link to pick a name and create a passkey:</p>
      <p style="margin:0 0 20px;">
        <a href="${safeInviteUrl}" style="display:inline-block; background:#C2563B; color:#ffffff; text-decoration:none; font-family:sans-serif; font-size:14px; font-weight:600; padding:11px 20px; border-radius:8px;">Accept your invite</a>
      </p>
      <p style="font-family:sans-serif; font-size:13px; color:#545F77; margin:0 0 8px;">Or enter this code on the homepage: <strong style="font-family:monospace; color:#22314F;">${safeCode}</strong></p>
      <p style="font-family:sans-serif; font-size:12px; color:#7F8697; margin:24px 0 0; padding-top:16px; border-top:1px solid #DFD1B4;">
        No spam, no newsletters. <a href="${safeUnsubscribeUrl}" style="color:#545F77;">Unsubscribe from waitlist emails</a>.
      </p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function looksLikeBounce(status: number, bodyText: string): boolean {
  if (status === 422 || status === 400) {
    return /bounce|invalid.+recipient|inactive|suppressed|mailbox|undeliverable/i.test(bodyText);
  }
  return false;
}

export function createConsoleEmailSender(): EmailSender {
  return {
    async sendWaitlistInvite(email: WaitlistInviteEmail): Promise<EmailSendResult> {
      console.log(`[waitlist-drip] To: ${email.to} | Invite: ${email.inviteUrl} | Unsubscribe: ${email.unsubscribeUrl}`);
      return { ok: true, messageId: `console-${email.inviteCode}` };
    },
  };
}

export function createResendEmailSender(apiKey: string, from: string): EmailSender {
  return {
    async sendWaitlistInvite(email: WaitlistInviteEmail): Promise<EmailSendResult> {
      const { subject, text, html } = renderInviteContent(email);
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from,
            to: [email.to],
            subject,
            text,
            html,
            headers: {
              'List-Unsubscribe': `<${email.unsubscribeUrl}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          }),
        });
        const raw = await response.text();
        if (!response.ok) {
          return {
            ok: false,
            bounced: looksLikeBounce(response.status, raw),
            error: `Resend HTTP ${response.status}: ${raw.slice(0, 200)}`,
          };
        }
        let messageId: string | undefined;
        try {
          const parsed = JSON.parse(raw) as { id?: unknown };
          if (typeof parsed.id === 'string') {
            messageId = parsed.id;
          }
        } catch {
          messageId = undefined;
        }
        return { ok: true, messageId };
      } catch (error) {
        return {
          ok: false,
          bounced: false,
          error: error instanceof Error ? error.message : 'Failed to reach Resend.',
        };
      }
    },
  };
}

export function createPostmarkEmailSender(serverToken: string, from: string): EmailSender {
  return {
    async sendWaitlistInvite(email: WaitlistInviteEmail): Promise<EmailSendResult> {
      const { subject, text, html } = renderInviteContent(email);
      try {
        const response = await fetch('https://api.postmarkapp.com/email', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-Postmark-Server-Token': serverToken,
          },
          body: JSON.stringify({
            From: from,
            To: email.to,
            Subject: subject,
            TextBody: text,
            HtmlBody: html,
            Headers: [
              { Name: 'List-Unsubscribe', Value: `<${email.unsubscribeUrl}>` },
              { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
            ],
          }),
        });
        const raw = await response.text();
        if (!response.ok) {
          return {
            ok: false,
            bounced: looksLikeBounce(response.status, raw),
            error: `Postmark HTTP ${response.status}: ${raw.slice(0, 200)}`,
          };
        }
        let messageId: string | undefined;
        try {
          const parsed = JSON.parse(raw) as { MessageID?: unknown };
          if (typeof parsed.MessageID === 'string') {
            messageId = parsed.MessageID;
          }
        } catch {
          messageId = undefined;
        }
        return { ok: true, messageId };
      } catch (error) {
        return {
          ok: false,
          bounced: false,
          error: error instanceof Error ? error.message : 'Failed to reach Postmark.',
        };
      }
    },
  };
}

export function createEmailSenderFromEnv(env: NodeJS.ProcessEnv = process.env): EmailSender {
  const provider = (env.WAITLIST_EMAIL_PROVIDER || '').trim().toLowerCase();
  const from = (env.WAITLIST_EMAIL_FROM || 'TwoTable <invites@twotable.app>').trim();

  if (provider === 'resend' && env.RESEND_API_KEY) {
    return createResendEmailSender(env.RESEND_API_KEY.trim(), from);
  }
  if (provider === 'postmark' && env.POSTMARK_SERVER_TOKEN) {
    return createPostmarkEmailSender(env.POSTMARK_SERVER_TOKEN.trim(), from);
  }
  return createConsoleEmailSender();
}
