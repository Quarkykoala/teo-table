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

export function sanitizeInitialStats(initial?: Partial<ComposeStats> | null): ComposeStats {
  const nonNegative = (value: number | undefined, max?: number): number => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return 0;
    }
    const rounded = Math.round(value);
    return max !== undefined ? Math.min(max, rounded) : rounded;
  };
  return {
    composeMs: nonNegative(initial?.composeMs, MAX_COMPOSE_MS),
    keystrokes: nonNegative(initial?.keystrokes),
    spokenMs: nonNegative(initial?.spokenMs, MAX_COMPOSE_MS),
    spokenChars: nonNegative(initial?.spokenChars),
  };
}

export function computeComposeMs(
  baseComposeMs: number,
  startedAt: number | null,
  now: number,
): number {
  const elapsed = startedAt === null ? 0 : Math.max(0, Math.round(now - startedAt));
  return Math.min(MAX_COMPOSE_MS, Math.max(0, Math.round(baseComposeMs)) + elapsed);
}

export function useComposeStats(initial?: Partial<ComposeStats> | null): ComposeStatsTracker {
  const initialStats = sanitizeInitialStats(initial);
  const baseComposeMsRef = useRef(initialStats.composeMs);
  const startedAtRef = useRef<number | null>(null);
  const keystrokesRef = useRef(initialStats.keystrokes);
  const spokenMsRef = useRef(initialStats.spokenMs);
  const spokenCharsRef = useRef(initialStats.spokenChars);

  const reset = (): void => {
    baseComposeMsRef.current = 0;
    startedAtRef.current = null;
    keystrokesRef.current = 0;
    spokenMsRef.current = 0;
    spokenCharsRef.current = 0;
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

  const snapshot = (): ComposeStats => ({
    composeMs: computeComposeMs(baseComposeMsRef.current, startedAtRef.current, Date.now()),
    keystrokes: keystrokesRef.current,
    spokenMs: spokenMsRef.current,
    spokenChars: spokenCharsRef.current,
  });

  return { handleInput, addSpoken, snapshot, reset };
}
