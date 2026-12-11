/**
 * Tracks how a person composes a post: time from the first typed input to submit,
 * plus how much of the text was actually typed in the box. Sent with every prompt
 * and answer as `composeMs` / `keystrokes`.
 *
 * We count `input` events rather than `keydown`, because phones (swipe typing,
 * autocorrect, dictation) and IMEs often insert text without a keydown per
 * character. Pasted and dropped text counts as zero, so the server's
 * "keystrokes >= 50% of length" rule still rejects mostly-pasted posts.
 */

import { useRef } from 'react';
import type { FormEvent } from 'react';

export interface ComposeStats {
  composeMs: number;
  keystrokes: number;
  spokenMs: number;
  spokenChars: number;
}

/** The server rejects compose times above a day; clamp instead of failing a real post. */
const MAX_COMPOSE_MS = 24 * 60 * 60 * 1000;

export interface ComposeStatsTracker {
  handleInput: (event: FormEvent<HTMLTextAreaElement>) => void;
  /** Records dictated text: how many characters went in and how long the person talked. */
  addSpoken: (chars: number, spokenMs: number) => void;
  /** Current stats, without resetting the tracker. */
  snapshot: () => ComposeStats;
  /** Restores previously saved stats (e.g. from sessionStorage after a refresh). */
  hydrate: (stats: Partial<ComposeStats>) => void;
  reset: () => void;
}

/** Ways text can land in the box without being typed. */
const NOT_TYPED = new Set([
  'insertFromPaste',
  'insertFromPasteAsQuotation',
  'insertFromDrop',
  'insertFromYank',
]);

/** How many "keystrokes" one input event is worth. */
export function typedUnits(inputType: string | undefined, data: string | null | undefined): number {
  if (!inputType) {
    return 1;
  }
  if (NOT_TYPED.has(inputType)) {
    return 0;
  }
  if (inputType.startsWith('insert')) {
    return Math.max(1, data?.length ?? 1);
  }
  // Deletions, undo/redo and formatting are still the person working on the text.
  return 1;
}

export function useComposeStats(): ComposeStatsTracker {
  const startedAtRef = useRef<number | null>(null);
  const baseComposeMsRef = useRef(0);
  const keystrokesRef = useRef(0);
  const spokenMsRef = useRef(0);
  const spokenCharsRef = useRef(0);

  const reset = (): void => {
    startedAtRef.current = null;
    baseComposeMsRef.current = 0;
    keystrokesRef.current = 0;
    spokenMsRef.current = 0;
    spokenCharsRef.current = 0;
  };

  const hydrate = (stats: Partial<ComposeStats>): void => {
    const composeMs = Math.min(MAX_COMPOSE_MS, Math.max(0, Math.round(stats.composeMs ?? 0)));
    baseComposeMsRef.current = composeMs;
    startedAtRef.current = composeMs > 0 ? Date.now() : null;
    keystrokesRef.current = Math.max(0, Math.round(stats.keystrokes ?? 0));
    spokenMsRef.current = Math.min(MAX_COMPOSE_MS, Math.max(0, Math.round(stats.spokenMs ?? 0)));
    spokenCharsRef.current = Math.max(0, Math.round(stats.spokenChars ?? 0));
  };

  const addSpoken = (chars: number, spokenMs: number): void => {
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now() - spokenMs;
    }
    spokenCharsRef.current += Math.max(0, chars);
    spokenMsRef.current = Math.min(MAX_COMPOSE_MS, spokenMsRef.current + Math.max(0, Math.round(spokenMs)));
  };

  const handleInput = (event: FormEvent<HTMLTextAreaElement>): void => {
    const native = event.nativeEvent as Partial<InputEvent>;
    const units = typedUnits(native.inputType, native.data);
    if (units === 0) {
      return;
    }
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
    }
    keystrokesRef.current += units;
  };

  const snapshot = (): ComposeStats => {
    const startedAt = startedAtRef.current;
    const elapsed = startedAt === null ? 0 : Math.max(0, Math.round(Date.now() - startedAt));
    return {
      composeMs: Math.min(MAX_COMPOSE_MS, baseComposeMsRef.current + elapsed),
      keystrokes: keystrokesRef.current,
      spokenMs: spokenMsRef.current,
      spokenChars: spokenCharsRef.current,
    };
  };

  return { handleInput, addSpoken, snapshot, hydrate, reset };
}
