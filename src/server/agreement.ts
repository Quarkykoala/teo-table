/** Records that a member said they are 18 or older and accepted the current terms (spec 008). */

import type { DatabaseSync } from 'node:sqlite';
import { TERMS_VERSION } from '../legal.ts';

export const AGREEMENT_ERROR = 'Confirm that you are 18 or older and agree to the terms first.';

/** Both must be exactly `true`, so a missing or odd value never counts as consent. */
export function hasBothConsents(body: Record<string, unknown>): boolean {
  return body.adult === true && body.acceptTerms === true;
}

export function needsAgreement(db: DatabaseSync, userId: string): boolean {
  const row = db
    .prepare('SELECT age_confirmed_at AS ageConfirmedAt, terms_version AS termsVersion FROM users WHERE id = ?')
    .get(userId) as { ageConfirmedAt: number | null; termsVersion: string | null } | undefined;
  return !row || row.ageConfirmedAt === null || row.termsVersion !== TERMS_VERSION;
}

export function recordAgreement(db: DatabaseSync, userId: string, now: number): void {
  db.prepare(
    `UPDATE users
        SET age_confirmed_at = COALESCE(age_confirmed_at, ?), terms_version = ?, terms_accepted_at = ?
      WHERE id = ?`,
  ).run(now, TERMS_VERSION, now, userId);
}
