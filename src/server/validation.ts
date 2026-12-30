import type { PostInput, ReportItemType, WallSort } from '../types.ts';

export interface WallCursor {
  lastActivityAt: number;
  id: number;
}

export interface Valid<T> {
  ok: true;
  value: T;
}

export interface Invalid {
  ok: false;
  error: string;
}

export type Result<T> = Valid<T> | Invalid;

export const PROMPT_MIN_LENGTH = 2;
export const PROMPT_MAX_LENGTH = 280;
export const ANSWER_MIN_LENGTH = 2;
export const ANSWER_MAX_LENGTH = 2000;
export const MESSAGE_MIN_LENGTH = 1;
export const MESSAGE_MAX_LENGTH = 1000;
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 40;
export const PASSKEY_LABEL_MAX_LENGTH = 60;
export const MAX_COMPOSE_MS = 24 * 60 * 60 * 1000;
export const KEYSTROKE_RATIO = 0.5;
/** Fast speech is ~15-20 chars/sec; anything far above that was not really spoken. */
export const MAX_SPOKEN_CHARS_PER_SECOND = 25;
export const DEFAULT_WALL_LIMIT = 20;
export const MIN_WALL_LIMIT = 1;
export const MAX_WALL_LIMIT = 50;

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TEXT_LIMITS = {
  prompt: { min: PROMPT_MIN_LENGTH, max: PROMPT_MAX_LENGTH, label: 'Prompt' },
  answer: { min: ANSWER_MIN_LENGTH, max: ANSWER_MAX_LENGTH, label: 'Answer' },
  message: { min: MESSAGE_MIN_LENGTH, max: MESSAGE_MAX_LENGTH, label: 'Message' },
  /** One Identity Map answer, and the one question asked at a drop table (spec 009). */
  mapAnswer: { min: 2, max: 1000, label: 'Each answer' },
  question: { min: 2, max: 300, label: 'Your question' },
} as const;

export type PostKind = keyof typeof TEXT_LIMITS;

function invalid(error: string): Invalid {
  return { ok: false, error };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

export function minimumKeystrokes(text: string): number {
  return Math.ceil(text.length * KEYSTROKE_RATIO);
}

export function validateText(raw: unknown, kind: PostKind): Result<string> {
  const limits = TEXT_LIMITS[kind];
  if (typeof raw !== 'string') {
    return invalid(`${limits.label} must be text.`);
  }
  const text = raw.trim();
  if (text.length < limits.min || text.length > limits.max) {
    return invalid(`${limits.label} must be between ${limits.min} and ${limits.max} characters.`);
  }
  return { ok: true, value: text };
}

/**
 * How many characters of dictation we believe: what the client says it dictated,
 * capped by how long the person actually spoke.
 */
export function creditedSpokenChars(spokenChars: number, spokenMs: number): number {
  return Math.min(spokenChars, Math.floor((spokenMs / 1000) * MAX_SPOKEN_CHARS_PER_SECOND));
}

export function validateKeystrokes(raw: unknown, text: string, spokenCredit = 0): Result<number> {
  if (!isInteger(raw) || raw < 0) {
    return invalid('keystrokes must be a non-negative integer.');
  }
  const minimum = minimumKeystrokes(text);
  if (raw + spokenCredit < minimum) {
    return invalid(
      spokenCredit > 0
        ? 'Most of this text was neither typed nor spoken here. Type or say it yourself.'
        : `keystrokes must be at least ${minimum} for ${text.length} characters of text.`,
    );
  }
  return { ok: true, value: raw };
}

function validateOptionalCount(raw: unknown, label: string, max: number): Result<number> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: 0 };
  }
  if (!isInteger(raw) || raw < 0 || raw > max) {
    return invalid(`${label} must be an integer between 0 and ${max}.`);
  }
  return { ok: true, value: raw };
}

export function validateComposeMs(raw: unknown): Result<number> {
  if (!isInteger(raw) || raw < 0 || raw > MAX_COMPOSE_MS) {
    return invalid(`composeMs must be an integer between 0 and ${MAX_COMPOSE_MS}.`);
  }
  return { ok: true, value: raw };
}

export function validateAnonymous(raw: unknown): Result<boolean> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: false };
  }
  if (typeof raw !== 'boolean') {
    return invalid('anonymous must be a boolean.');
  }
  return { ok: true, value: raw };
}

export function validatePost(raw: unknown, kind: PostKind): Result<PostInput> {
  const body = isPlainObject(raw) ? raw : {};
  const text = validateText(body.text, kind);
  if (!text.ok) {
    return text;
  }
  const spokenMs = validateOptionalCount(body.spokenMs, 'spokenMs', MAX_COMPOSE_MS);
  if (!spokenMs.ok) {
    return spokenMs;
  }
  const spokenChars = validateOptionalCount(body.spokenChars, 'spokenChars', TEXT_LIMITS[kind].max * 4);
  if (!spokenChars.ok) {
    return spokenChars;
  }
  const keystrokes = validateKeystrokes(
    body.keystrokes,
    text.value,
    creditedSpokenChars(spokenChars.value, spokenMs.value),
  );
  if (!keystrokes.ok) {
    return keystrokes;
  }
  const composeMs = validateComposeMs(body.composeMs);
  if (!composeMs.ok) {
    return composeMs;
  }
  const anonymous = validateAnonymous(body.anonymous);
  if (!anonymous.ok) {
    return anonymous;
  }
  return {
    ok: true,
    value: {
      text: text.value,
      anonymous: anonymous.value,
      composeMs: composeMs.value,
      keystrokes: keystrokes.value,
      spokenMs: spokenMs.value,
      spokenChars: Math.min(spokenChars.value, text.value.length),
    },
  };
}

export function validateDisplayName(raw: unknown): Result<string> {
  if (typeof raw !== 'string') {
    return invalid('Display name must be text.');
  }
  const displayName = raw.trim();
  if (displayName.length < DISPLAY_NAME_MIN_LENGTH || displayName.length > DISPLAY_NAME_MAX_LENGTH) {
    return invalid(
      `Display name must be between ${DISPLAY_NAME_MIN_LENGTH} and ${DISPLAY_NAME_MAX_LENGTH} characters.`,
    );
  }
  return { ok: true, value: displayName };
}

export const ISO_COUNTRY_CODES: ReadonlySet<string> = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ ' +
    'BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ ' +
    'DE DJ DK DM DO DZ EC EE EG EH ER ES ET ' +
    'FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY ' +
    'HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY ' +
    'MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
    'NA NC NE NF NG NI NL NO NP NR NU NZ OM ' +
    'PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA ' +
    'RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ ' +
    'TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
    'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
  ).split(' '),
);

export function validateCountry(raw: unknown): Result<string | null> {
  if (raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return invalid('Country must be a two-letter ISO code or null.');
  }
  const code = raw.trim().toUpperCase();
  if (!ISO_COUNTRY_CODES.has(code)) {
    return invalid('Country must be a valid ISO 3166-1 alpha-2 code.');
  }
  return { ok: true, value: code };
}

export function validatePasskeyLabel(raw: unknown): Result<string> {
  if (typeof raw !== 'string') {
    return invalid('Passkey name must be text.');
  }
  const label = raw.trim().replace(/\s+/g, ' ');
  if (label.length < 1 || label.length > PASSKEY_LABEL_MAX_LENGTH) {
    return invalid(`Passkey name must be between 1 and ${PASSKEY_LABEL_MAX_LENGTH} characters.`);
  }
  return { ok: true, value: label };
}

export function validateItemType(raw: unknown): Result<ReportItemType> {
  if (raw === 'prompt' || raw === 'answer') {
    return { ok: true, value: raw };
  }
  return invalid('itemType must be "prompt" or "answer".');
}

function validatePositiveInteger(raw: unknown, label: string): Result<number> {
  const value = typeof raw === 'string' ? Number(raw) : raw;
  if (!isInteger(value) || value < 1) {
    return invalid(`${label} must be a positive integer.`);
  }
  return { ok: true, value };
}

export function validateItemId(raw: unknown): Result<number> {
  return validatePositiveInteger(raw, 'itemId');
}

export function validatePromptId(raw: unknown): Result<number> {
  return validatePositiveInteger(raw, 'promptId');
}

export function parseLimit(raw: unknown): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_WALL_LIMIT;
  }
  const value =
    typeof raw === 'string'
      ? raw.trim() === ''
        ? Number.NaN
        : Number(raw.trim())
      : typeof raw === 'number'
        ? raw
        : Number.NaN;
  if (!Number.isFinite(value)) {
    return DEFAULT_WALL_LIMIT;
  }
  const limit = Math.trunc(value);
  if (limit < MIN_WALL_LIMIT) {
    return MIN_WALL_LIMIT;
  }
  if (limit > MAX_WALL_LIMIT) {
    return MAX_WALL_LIMIT;
  }
  return limit;
}

export function parseBefore(raw: unknown): Result<number | undefined> {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: undefined };
  }
  const value = typeof raw === 'string' ? Number(raw) : raw;
  if (!isInteger(value) || value < 1) {
    return invalid('before must be a positive integer.');
  }
  return { ok: true, value };
}

export function parseSort(raw: unknown): Result<WallSort | undefined> {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: undefined };
  }
  if (raw === 'activity' || raw === 'newest') {
    return { ok: true, value: raw };
  }
  return invalid('sort must be "activity" or "newest".');
}

export function encodeWallCursor(lastActivityAt: number, id: number): string {
  return Buffer.from(`${lastActivityAt}:${id}`, 'utf8').toString('base64url');
}

const CURSOR_PATTERN = /^(\d+):(\d+)$/;

export function parseCursor(raw: unknown): Result<WallCursor | undefined> {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    return invalid('cursor is invalid.');
  }
  let decoded: string;
  try {
    decoded = Buffer.from(raw, 'base64url').toString('utf8');
  } catch {
    return invalid('cursor is invalid.');
  }
  const match = CURSOR_PATTERN.exec(decoded);
  if (!match) {
    return invalid('cursor is invalid.');
  }
  const lastActivityAt = Number(match[1]);
  const id = Number(match[2]);
  if (!Number.isSafeInteger(lastActivityAt) || lastActivityAt < 0 || !Number.isSafeInteger(id) || id < 1) {
    return invalid('cursor is invalid.');
  }
  return { ok: true, value: { lastActivityAt, id } };
}

export function validateUserId(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const userId = raw.trim();
  return USER_ID_PATTERN.test(userId) ? userId : null;
}

export const WAITLIST_EMAIL_MAX_LENGTH = 254;
export const WAITLIST_NOTE_MAX_LENGTH = 280;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateWaitlistEmail(raw: unknown): Result<string> {
  if (typeof raw !== 'string') {
    return invalid('Enter a valid email address.');
  }
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > WAITLIST_EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) {
    return invalid('Enter a valid email address.');
  }
  const [local, domain] = email.split('@');
  if (!local || !domain || local.length > 64 || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return invalid('Enter a valid email address.');
  }
  return { ok: true, value: email };
}

export function validateWaitlistNote(raw: unknown): Result<string | null> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return invalid('Note must be text.');
  }
  const note = raw.trim();
  if (note.length === 0) {
    return { ok: true, value: null };
  }
  if (note.length > WAITLIST_NOTE_MAX_LENGTH) {
    return invalid(`Keep your note under ${WAITLIST_NOTE_MAX_LENGTH} characters.`);
  }
  return { ok: true, value: note };
}
