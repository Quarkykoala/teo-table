/**
 * Page side of dictation: one shared worker for the whole page, a tiny store for
 * model-download status and debug metrics, and live sessions that stream audio to
 * the worker and text back.
 */

import { crashLedger } from './crashLedger';
import { DictationError, dictationErrorMessage, type DictationErrorKind } from './errors';
import {
  DICTATION_SAMPLE_RATE,
  finishTimeoutMs,
  LOAD_STALL_TIMEOUT_MS,
  MODEL_APPROX_MB,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';
import { detectThreads } from './threads';

export { DictationError, dictationErrorMessage, MODEL_APPROX_MB, type DictationErrorKind };

export type ModelStatus =
  | { state: 'idle' }
  | { state: 'downloading'; percent: number; approxMb: number }
  | { state: 'ready' }
  | { state: 'error'; message: string };

export interface DictationDebugInfo {
  disabled: boolean;
  threads: number;
  isolated: boolean;
  sampleRate: number | null;
  loadSeconds: number | null;
  lastProcessSeconds: number | null;
  lastAudioSeconds: number | null;
  lastErrorKind: string | null;
}

/** Longest single recording. */
export const MAX_RECORDING_MS = 120_000;

interface SessionEntry {
  onPartial: (text: string) => void;
  resolve: (text: string) => void;
  fail: (error: Error) => void;
  sampleCount: number;
  finishing: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

let worker: Worker | null = null;
let modelStatus: ModelStatus = { state: 'idle' };
let loadStallTimer: ReturnType<typeof setTimeout> | null = null;
let nextId = 1;
const sessions = new Map<number, SessionEntry>();
const listeners = new Set<() => void>();
const debugListeners = new Set<() => void>();

let debugInfo: DictationDebugInfo = {
  disabled: crashLedger.disabled(),
  threads: detectThreads(),
  isolated: typeof globalThis.crossOriginIsolated === 'boolean' && globalThis.crossOriginIsolated,
  sampleRate: null,
  loadSeconds: null,
  lastProcessSeconds: null,
  lastAudioSeconds: null,
  lastErrorKind: null,
};

function setStatus(next: ModelStatus): void {
  modelStatus = next;
  listeners.forEach((listener) => listener());
}

function updateDebug(patch: Partial<DictationDebugInfo>): void {
  debugInfo = { ...debugInfo, ...patch };
  debugListeners.forEach((listener) => listener());
}

export function subscribeModelStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getModelStatus(): ModelStatus {
  return modelStatus;
}

export function subscribeDebugInfo(listener: () => void): () => void {
  debugListeners.add(listener);
  return () => debugListeners.delete(listener);
}

export function getDebugInfo(): DictationDebugInfo {
  return debugInfo;
}

export function setDebugSampleRate(sampleRate: number): void {
  updateDebug({ sampleRate });
}

export function recordDebugError(error: unknown): void {
  const kind = error instanceof DictationError ? error.kind : 'unknown';
  updateDebug({ lastErrorKind: kind });
}

export function getCrashCount(): number {
  return crashLedger.crashes();
}

export function resetDictationCrashes(): void {
  crashLedger.resetCrashes();
  updateDebug({
    disabled: crashLedger.disabled(),
    lastErrorKind: null,
  });
  if (modelStatus.state === 'error') {
    setStatus({ state: 'idle' });
  }
}

function clearLoadStallTimer(): void {
  if (loadStallTimer !== null) {
    clearTimeout(loadStallTimer);
    loadStallTimer = null;
  }
}

function endSession(id: number): SessionEntry | undefined {
  const entry = sessions.get(id);
  if (entry && entry.timer !== null) clearTimeout(entry.timer);
  sessions.delete(id);
  return entry;
}

function failAllSessions(error: Error): void {
  for (const id of [...sessions.keys()]) {
    endSession(id)?.fail(error);
  }
}

function terminateWorker(): void {
  if (!worker) return;
  worker.terminate();
  worker = null;
}

function failWorker(error: Error): void {
  clearLoadStallTimer();
  failAllSessions(error);
  terminateWorker();
  recordDebugError(error);
  setStatus({ state: 'error', message: error.message });
}

function startLoadStallTimer(): void {
  clearLoadStallTimer();
  loadStallTimer = setTimeout(() => {
    loadStallTimer = null;
    failWorker(new DictationError('stalled', 'Voice model download stalled.'));
  }, LOAD_STALL_TIMEOUT_MS);
}

/** Starts once the person has stopped talking and the model is loaded. */
function startFinishTimer(entry: SessionEntry): void {
  if (entry.timer !== null) return;
  entry.timer = setTimeout(() => {
    // A stuck WASM call cannot be cancelled, so reset the worker for the next attempt.
    failWorker(new DictationError('timeout', 'Transcription timed out.'));
  }, finishTimeoutMs(entry.sampleCount));
}

function getWorker(): Worker {
  if (worker) return worker;
  if (typeof Worker === 'undefined') {
    throw new DictationError('unsupported', 'Web Workers are not supported in this browser.');
  }

  const created = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker = created;

  created.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
    if (worker !== created) return;
    const message = event.data;
    switch (message.type) {
      case 'progress':
        if (modelStatus.state !== 'ready') {
          startLoadStallTimer();
          setStatus({
            state: 'downloading',
            percent: message.total > 0 ? Math.min(99, Math.round((message.loaded / message.total) * 100)) : 0,
            approxMb: MODEL_APPROX_MB,
          });
        }
        break;
      case 'ready':
        clearLoadStallTimer();
        updateDebug({ loadSeconds: message.loadMs / 1000 });
        setStatus({ state: 'ready' });
        for (const entry of sessions.values()) {
          if (entry.finishing) startFinishTimer(entry);
        }
        break;
      case 'partial':
        sessions.get(message.id)?.onPartial(message.text);
        break;
      case 'result': {
        const entry = endSession(message.id);
        if (entry) {
          updateDebug({
            lastProcessSeconds: message.processMs / 1000,
            lastAudioSeconds: entry.sampleCount / DICTATION_SAMPLE_RATE,
          });
          entry.resolve(message.text);
        }
        break;
      }
      case 'error':
        if (message.stage === 'unhandled') {
          failWorker(new DictationError('crash', message.message));
          break;
        }
        if (message.stage === 'load') {
          clearLoadStallTimer();
          const loadError = new DictationError('download', message.message);
          recordDebugError(loadError);
          failAllSessions(loadError);
          setStatus({ state: 'error', message: message.message });
          break;
        }
        {
          const transcribeError = new DictationError('crash', message.message);
          recordDebugError(transcribeError);
          if (message.id !== undefined) {
            endSession(message.id)?.fail(transcribeError);
          } else {
            setStatus({ state: 'error', message: message.message });
          }
        }
        break;
    }
  });

  created.onerror = (event: ErrorEvent) => {
    if (worker !== created) return;
    failWorker(new DictationError('crash', event.message || 'Dictation worker crashed.'));
  };

  created.onmessageerror = () => {
    if (worker !== created) return;
    failWorker(new DictationError('crash', 'Dictation worker message error.'));
  };

  return created;
}

function send(request: WorkerRequest, transfer: Transferable[] = []): void {
  getWorker().postMessage(request, transfer);
}

/** Starts downloading the model (no-op once started). Safe to call on every mic press. */
export function preloadModel(): void {
  const threads = detectThreads();
  const disabled = crashLedger.disabled();
  updateDebug({
    disabled,
    threads,
    isolated: typeof globalThis.crossOriginIsolated === 'boolean' && globalThis.crossOriginIsolated,
  });
  if (disabled) return;
  if (modelStatus.state === 'idle' || modelStatus.state === 'error') {
    setStatus({ state: 'downloading', percent: 0, approxMb: MODEL_APPROX_MB });
    startLoadStallTimer();
    try {
      send({ type: 'load', threads });
    } catch (error) {
      clearLoadStallTimer();
      const err = error instanceof Error ? error : new Error(String(error));
      recordDebugError(err);
      setStatus({ state: 'error', message: err.message });
    }
  }
}

export interface TranscriptionSession {
  push: (samples: Float32Array) => void;
  finish: () => Promise<string>;
  cancel: () => void;
}

export interface TranscriptionHandlers {
  /** Everything heard so far; later words may still change. */
  onPartial: (text: string) => void;
  /** The session failed while the person was still talking. */
  onError: () => void;
}

/**
 * One live dictation session: audio is streamed to the worker as it is captured and text comes
 * back while the person talks. The crash-ledger busy marker spans from the first audio until
 * finish, error or cancel.
 */
export function createTranscriptionSession({ onPartial, onError }: TranscriptionHandlers): TranscriptionSession {
  if (crashLedger.disabled()) {
    throw new DictationError('crash', 'Voice typing is disabled after repeated crashes.');
  }
  const id = nextId++;
  let ended = false;
  let failure: Error | null = null;
  let settle: { resolve: (text: string) => void; reject: (error: Error) => void } | null = null;

  const end = (): void => {
    ended = true;
    crashLedger.clearBusy();
  };

  const entry: SessionEntry = {
    onPartial,
    resolve: (text) => {
      end();
      crashLedger.recordSuccess();
      settle?.resolve(text.trim());
    },
    fail: (error) => {
      end();
      failure = error;
      if (settle) settle.reject(error);
      else onError();
    },
    sampleCount: 0,
    finishing: false,
    timer: null,
  };

  const started = (): boolean => sessions.has(id);

  return {
    push(samples) {
      if (ended || entry.finishing || samples.length === 0) return;
      if (!started()) {
        sessions.set(id, entry);
        crashLedger.markBusy();
        send({ type: 'start', id, threads: detectThreads() });
      }
      entry.sampleCount += samples.length;
      send({ type: 'audio', id, samples }, [samples.buffer]);
    },

    finish() {
      if (failure) return Promise.reject(failure);
      if (ended || !started()) return Promise.resolve('');
      return new Promise<string>((resolve, reject) => {
        settle = { resolve, reject };
        entry.finishing = true;
        if (modelStatus.state !== 'downloading') startFinishTimer(entry);
        send({ type: 'stop', id });
      });
    },

    cancel() {
      if (ended) return;
      const wasStarted = started();
      endSession(id);
      end();
      settle?.resolve('');
      if (wasStarted && worker) send({ type: 'cancel', id });
    },
  };
}

export function isDictationSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof AudioContext !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia
  );
}
