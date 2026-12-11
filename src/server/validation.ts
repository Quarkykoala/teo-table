import type { PostInput, ReportItemType } from '../types.ts';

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
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 40;
export const MAX_COMPOSE_MS = 24 * 60 * 60 * 1000;
export const KEYSTROKE_RATIO = 0.5;
/** Fast speech is ~15-20 chars/sec; anything far above that was not really spoken. */
export const MAX_SPOKEN_CHARS_PER_SECOND = 25;
export const DEFAULT_WALL_LIMIT = 20;
export const MIN_WALL_LIMIT = 1;
export const MAX_WALL_LIMIT = 50;

/** Stricter human-composition thresholds for unauthenticated trial answers. */
export const TRIAL_MIN_COMPOSE_MS = 1_500;
export const TRIAL_MS_PER_CHAR = 30;
export const TRIAL_MAX_MIN_COMPOSE_MS = 5_000;
export const TRIAL_MIN_SPOKEN_MS = 500;
export const EMAIL_MAX_LENGTH = 254;
export const DEVICE_ID_MAX_LENGTH = 128;

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const TEXT_LIMITS = {
  prompt: { min: PROMPT_MIN_LENGTH, max: PROMPT_MAX_LENGTH, label: 'Prompt' },
  answer: { min: ANSWER_MIN_LENGTH, max: ANSWER_MAX_LENGTH, label: 'Answer' },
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

export function validateUserId(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const userId = raw.trim();
  return USER_ID_PATTERN.test(userId) ? userId : null;
}

export function minimumTrialComposeMs(textLength: number): number {
  return Math.max(TRIAL_MIN_COMPOSE_MS, Math.min(textLength * TRIAL_MS_PER_CHAR, TRIAL_MAX_MIN_COMPOSE_MS));
}

export function validateEmail(raw: unknown, required: boolean): Result<string | null> {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return required ? invalid('Enter your email so we can send your invite link.') : { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return invalid('Email must be text.');
  }
  const email = raw.trim();
  if (email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) {
    return invalid('Enter a valid email address.');
  }
  return { ok: true, value: email };
}

export function validateDeviceId(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > DEVICE_ID_MAX_LENGTH) {
    return null;
  }
  return trimmed;
}

export interface ValidatedTrialAnswer extends PostInput {
  promptId: number;
  displayName: string;
  spokenMs: number;
  spokenChars: number;
  email: string | null;
  preferReview: boolean;
  deviceId: string | null;
}

export function validateTrialAnswer(
  raw: unknown,
  options: { requireEmail: boolean },
): Result<ValidatedTrialAnswer> {
  const body = isPlainObject(raw) ? raw : {};

  const promptId = validatePromptId(body.promptId);
  if (!promptId.ok) {
    return promptId;
  }

  const displayName = validateDisplayName(body.displayName);
  if (!displayName.ok) {
    return displayName;
  }

  const post = validatePost(body, 'answer');
  if (!post.ok) {
    return post;
  }

  const spokenMs = post.value.spokenMs ?? 0;
  const spokenChars = post.value.spokenChars ?? 0;

  // Trial answers require explicit human typing or dictation duration proportional to text length.
  if (post.value.keystrokes <= 0 && (spokenMs < TRIAL_MIN_SPOKEN_MS || spokenChars <= 0)) {
    return invalid('Type or speak your answer directly — automated or pasted answers are not accepted.');
  }

  const minCompose = minimumTrialComposeMs(post.value.text.length);
  if (Math.max(post.value.composeMs, spokenMs) < minCompose) {
    return invalid('Take a moment to write or speak your answer in your own words before submitting.');
  }

  const preferReview = body.preferReview === true;
  const email = validateEmail(body.email, options.requireEmail || preferReview);
  if (!email.ok) {
    return email;
  }

  return {
    ok: true,
    value: {
      ...post.value,
      promptId: promptId.value,
      displayName: displayName.value,
      spokenMs,
      spokenChars,
      email: email.value,
      preferReview,
      deviceId: validateDeviceId(body.deviceId),
    },
  };
}
