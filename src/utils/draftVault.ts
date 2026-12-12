/**
 * Tab-scoped draft persistence backed by `sessionStorage`.
 * Preserves human-typed drafts and compose provenance counters across
 * same-tab reloads and session expirations without leaking across sessions.
 */

import type { ComposeStats } from '../components/useComposeStats';

export interface DraftRecord extends ComposeStats {
  text: string;
  anonymous: boolean;
}

const DRAFT_KEY_PREFIX = 'twotable:draft:';
const MAX_COMPOSE_MS = 24 * 60 * 60 * 1000;

export function draftKey(composerId: string): string {
  return `${DRAFT_KEY_PREFIX}${composerId}`;
}

function defaultStorage(): Storage | null {
  try {
    return typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis
      ? globalThis.sessionStorage
      : null;
  } catch {
    return null;
  }
}

function nonNegativeInt(value: unknown, max?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  const rounded = Math.round(value);
  return max !== undefined ? Math.min(max, rounded) : rounded;
}

export function loadDraft(
  composerId: string,
  storage: Storage | null = defaultStorage(),
): DraftRecord | null {
  if (!storage) {
    return null;
  }

  let raw: string | null;
  try {
    raw = storage.getItem(draftKey(composerId));
  } catch {
    return null;
  }

  if (!raw) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (typeof record.text !== 'string' || record.text.length === 0) {
    return null;
  }

  return {
    text: record.text,
    anonymous: record.anonymous === true,
    composeMs: nonNegativeInt(record.composeMs, MAX_COMPOSE_MS),
    keystrokes: nonNegativeInt(record.keystrokes),
    spokenMs: nonNegativeInt(record.spokenMs, MAX_COMPOSE_MS),
    spokenChars: nonNegativeInt(record.spokenChars),
  };
}

export function saveDraft(
  composerId: string,
  draft: DraftRecord,
  storage: Storage | null = defaultStorage(),
): boolean {
  if (!storage) {
    return false;
  }

  if (draft.text.length === 0) {
    clearDraft(composerId, storage);
    return false;
  }

  const sanitized: DraftRecord = {
    text: draft.text,
    anonymous: draft.anonymous === true,
    composeMs: nonNegativeInt(draft.composeMs, MAX_COMPOSE_MS),
    keystrokes: nonNegativeInt(draft.keystrokes),
    spokenMs: nonNegativeInt(draft.spokenMs, MAX_COMPOSE_MS),
    spokenChars: nonNegativeInt(draft.spokenChars),
  };

  try {
    storage.setItem(draftKey(composerId), JSON.stringify(sanitized));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(
  composerId: string,
  storage: Storage | null = defaultStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(draftKey(composerId));
  } catch {
    // Ignore storage removal errors (e.g. restricted browsing contexts).
  }
}
