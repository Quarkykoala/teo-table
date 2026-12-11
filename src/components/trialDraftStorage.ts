/**
 * Persists an uninvited visitor's unsent trial answer draft in sessionStorage so
 * refreshing or switching browsers during passkey checks does not lose their words
 * or their accumulated human-typing telemetry.
 */

import type { ComposeStats } from './useComposeStats';

export const TRIAL_DRAFT_STORAGE_KEY = 'twotable:trial-draft:v1';
export const TRIAL_DEVICE_STORAGE_KEY = 'twotable:trial-device:v1';

export interface StoredTrialDraft {
  promptId: number;
  text: string;
  displayName: string;
  anonymous: boolean;
  email: string;
  stats: ComposeStats;
  registrationToken?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultSessionStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function defaultLocalStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function clampNonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
}

export function loadTrialDraft(
  promptId: number,
  storage: StorageLike | null = defaultSessionStorage(),
): StoredTrialDraft | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(TRIAL_DRAFT_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredTrialDraft> | null;
    if (!parsed || typeof parsed !== 'object' || parsed.promptId !== promptId) {
      return null;
    }
    const text = typeof parsed.text === 'string' ? parsed.text : '';
    const displayName = typeof parsed.displayName === 'string' ? parsed.displayName : '';
    const anonymous = parsed.anonymous === true;
    const email = typeof parsed.email === 'string' ? parsed.email : '';
    const rawStats = (parsed.stats ?? {}) as Partial<ComposeStats>;
    const stats: ComposeStats = {
      composeMs: clampNonNegativeInt(rawStats.composeMs),
      keystrokes: clampNonNegativeInt(rawStats.keystrokes),
      spokenMs: clampNonNegativeInt(rawStats.spokenMs),
      spokenChars: clampNonNegativeInt(rawStats.spokenChars),
    };
    const registrationToken =
      typeof parsed.registrationToken === 'string' && parsed.registrationToken.length > 0
        ? parsed.registrationToken
        : undefined;
    return { promptId, text, displayName, anonymous, email, stats, registrationToken };
  } catch {
    return null;
  }
}

export function getSavedDraftPromptId(
  storage: StorageLike | null = defaultSessionStorage(),
): number | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(TRIAL_DRAFT_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as { promptId?: unknown; text?: unknown } | null;
    if (
      parsed &&
      typeof parsed.promptId === 'number' &&
      Number.isInteger(parsed.promptId) &&
      typeof parsed.text === 'string' &&
      parsed.text.trim().length > 0
    ) {
      return parsed.promptId;
    }
  } catch {
    return null;
  }
  return null;
}

export function saveTrialDraft(
  draft: StoredTrialDraft,
  storage: StorageLike | null = defaultSessionStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    if (draft.text.length === 0 && draft.displayName.length === 0 && draft.email.length === 0) {
      storage.removeItem(TRIAL_DRAFT_STORAGE_KEY);
      return;
    }
    storage.setItem(TRIAL_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Storage quota or private browsing restrictions should never break typing.
  }
}

export function clearTrialDraft(
  promptId?: number,
  storage: StorageLike | null = defaultSessionStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    if (promptId !== undefined) {
      const existing = loadTrialDraft(promptId, storage);
      if (!existing) {
        return;
      }
    }
    storage.removeItem(TRIAL_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function getOrCreateDeviceId(
  storage: StorageLike | null = defaultLocalStorage(),
): string | undefined {
  if (!storage) {
    return undefined;
  }
  try {
    const existing = storage.getItem(TRIAL_DEVICE_STORAGE_KEY);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    storage.setItem(TRIAL_DEVICE_STORAGE_KEY, created);
    return created;
  } catch {
    return undefined;
  }
}
