/**
 * Tracks page-kill crashes (e.g. iOS out-of-memory reloads) across reloads.
 * A sessionStorage marker is set right before transcription and cleared when it
 * finishes or fails normally; if the marker survives into the next page load,
 * the previous run killed the tab, so we step down to a smaller model or stop.
 */

export const BUSY_MARKER_KEY = 'tt-dictation-busy';
export const CRASH_COUNT_KEY = 'tt-dictation-crashes';

export const BASE_MODEL_ID = 'onnx-community/moonshine-base-ONNX';
export const TINY_MODEL_ID = 'onnx-community/moonshine-tiny-ONNX';
export const BASE_MODEL_APPROX_MB = 64;
export const TINY_MODEL_APPROX_MB = 28;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CrashLedgerStorage {
  session: StorageLike | null;
  local: StorageLike | null;
}

export interface DictationModelChoice {
  modelId: string;
  approxMb: number;
}

export interface CrashLedger {
  crashes(): number;
  modelChoice(): DictationModelChoice | null;
  markBusy(): void;
  clearBusy(): void;
  recordSuccess(): void;
}

function parseCrashCount(raw: string | null): number {
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function safeGet(storage: StorageLike | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage: StorageLike | null, key: string, value: string): void {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function safeRemove(storage: StorageLike | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore private-mode storage errors.
  }
}

function browserStorage(): CrashLedgerStorage {
  if (typeof window === 'undefined') {
    return { session: null, local: null };
  }
  let session: StorageLike | null = null;
  let local: StorageLike | null = null;
  try {
    session = window.sessionStorage;
  } catch {
    session = null;
  }
  try {
    local = window.localStorage;
  } catch {
    local = null;
  }
  return { session, local };
}

export function chooseModelForCrashes(crashes: number): DictationModelChoice | null {
  if (crashes >= 2) return null;
  if (crashes >= 1) return { modelId: TINY_MODEL_ID, approxMb: TINY_MODEL_APPROX_MB };
  return { modelId: BASE_MODEL_ID, approxMb: BASE_MODEL_APPROX_MB };
}

export function createCrashLedger(storage: CrashLedgerStorage = browserStorage()): CrashLedger {
  let crashCount = parseCrashCount(safeGet(storage.local, CRASH_COUNT_KEY));

  // If the previous page died mid-transcription, record the crash and clear the marker.
  if (safeGet(storage.session, BUSY_MARKER_KEY) !== null) {
    crashCount += 1;
    safeSet(storage.local, CRASH_COUNT_KEY, String(crashCount));
    safeRemove(storage.session, BUSY_MARKER_KEY);
  }

  return {
    crashes: () => crashCount,
    modelChoice: () => chooseModelForCrashes(crashCount),
    markBusy: () => safeSet(storage.session, BUSY_MARKER_KEY, '1'),
    clearBusy: () => safeRemove(storage.session, BUSY_MARKER_KEY),
    recordSuccess: () => {
      crashCount = 0;
      safeSet(storage.local, CRASH_COUNT_KEY, '0');
    },
  };
}

export const crashLedger = createCrashLedger();
