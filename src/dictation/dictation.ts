/**
 * Page side of dictation: one shared worker for the whole page, a tiny store for
 * model-download status and debug metrics, and a sequential transcription queue
 * for live audio segments.
 */

import { crashLedger } from './crashLedger';
import { DictationError, dictationErrorMessage, type DictationErrorKind } from './errors';
import {
  chunkTimeoutMs,
  DICTATION_SAMPLE_RATE,
  LOAD_STALL_TIMEOUT_MS,
  MODEL_APPROX_MB,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';
import { detectThreads } from './threads';

export { DictationError, dictationErrorMessage, MODEL_APPROX_MB, type DictationErrorKind };

/** True when a chunk is (near) silent, so we avoid running inference on silence. */
export function isSilent(audio: Float32Array): boolean {
  let peak = 0;
  let sumSquares = 0;
  for (let i = 0; i < audio.length; i += 1) {
    const value = Math.abs(audio[i]);
    if (value > peak) peak = value;
    sumSquares += value * value;
  }
  const rms = audio.length > 0 ? Math.sqrt(sumSquares / audio.length) : 0;
  return rms < 0.003 && peak < 0.02;
}

export type ModelStatus =
  | { state: 'idle' }
  | { state: 'downloading'; percent: number; approxMb: number }
  | { state: 'ready' }
  | { state: 'error'; message: string };

export interface DictationDebugInfo {
  modelId: string | null;
  threads: number;
  isolated: boolean;
  sampleRate: number | null;
  loadSeconds: number | null;
  lastProcessSeconds: number | null;
  lastAudioSeconds: number | null;
  lastErrorKind: string | null;
}

/** Longest single recording; Moonshine is trained on short utterances, so we chunk. */
export const MAX_RECORDING_MS = 120_000;

interface ChunkResult {
  text: string;
  processMs: number;
}

interface PendingRequest {
  resolve: (result: ChunkResult) => void;
  reject: (error: Error) => void;
  timeoutMs: number;
  timer: ReturnType<typeof setTimeout> | null;
}

let worker: Worker | null = null;
let modelStatus: ModelStatus = { state: 'idle' };
let loadStallTimer: ReturnType<typeof setTimeout> | null = null;
let nextId = 1;
const pending = new Map<number, PendingRequest>();
const listeners = new Set<() => void>();
const debugListeners = new Set<() => void>();

let debugInfo: DictationDebugInfo = {
  modelId: crashLedger.modelChoice()?.modelId ?? null,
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

export function setDebugAudioSeconds(audioSeconds: number): void {
  updateDebug({ lastProcessSeconds: null, lastAudioSeconds: audioSeconds });
}

export function recordDebugError(error: unknown): void {
  const kind = error instanceof DictationError ? error.kind : 'unknown';
  updateDebug({ lastErrorKind: kind });
}

export function getCrashCount(): number {
  return crashLedger.crashes();
}

function clearLoadStallTimer(): void {
  if (loadStallTimer !== null) {
    clearTimeout(loadStallTimer);
    loadStallTimer = null;
  }
}

function clearPendingTimer(entry: PendingRequest): void {
  if (entry.timer !== null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
}

function rejectAllPending(error: Error): void {
  for (const entry of pending.values()) {
    clearPendingTimer(entry);
    entry.reject(error);
  }
  pending.clear();
}

function terminateWorker(): void {
  if (!worker) return;
  worker.terminate();
  worker = null;
}

function failWorker(error: Error): void {
  clearLoadStallTimer();
  rejectAllPending(error);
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

function startChunkTimer(id: number, entry: PendingRequest): void {
  clearPendingTimer(entry);
  entry.timer = setTimeout(() => {
    const current = pending.get(id);
    if (!current) return;
    pending.delete(id);
    const timeoutError = new DictationError('timeout', 'Transcription timed out.');
    current.reject(timeoutError);
    // A stuck WASM call cannot be cancelled, so reset the worker for the next attempt.
    failWorker(timeoutError);
  }, entry.timeoutMs);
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
          const approxMb =
            modelStatus.state === 'downloading'
              ? modelStatus.approxMb
              : (crashLedger.modelChoice()?.approxMb ?? MODEL_APPROX_MB);
          setStatus({
            state: 'downloading',
            percent: message.total > 0 ? Math.min(99, Math.round((message.loaded / message.total) * 100)) : 0,
            approxMb,
          });
        }
        break;
      case 'ready':
        clearLoadStallTimer();
        updateDebug({ loadSeconds: message.loadMs / 1000 });
        setStatus({ state: 'ready' });
        for (const [id, entry] of pending) {
          if (entry.timer === null) {
            startChunkTimer(id, entry);
          }
        }
        break;
      case 'result': {
        const entry = pending.get(message.id);
        if (entry) {
          clearPendingTimer(entry);
          pending.delete(message.id);
          entry.resolve({ text: message.text, processMs: message.processMs });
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
          if (message.id !== undefined) {
            const entry = pending.get(message.id);
            if (entry) {
              clearPendingTimer(entry);
              pending.delete(message.id);
              entry.reject(loadError);
            }
          } else {
            rejectAllPending(loadError);
            setStatus({ state: 'error', message: message.message });
          }
          break;
        }
        {
          const transcribeError = new DictationError('crash', message.message);
          recordDebugError(transcribeError);
          if (message.id !== undefined) {
            const entry = pending.get(message.id);
            if (entry) {
              clearPendingTimer(entry);
              pending.delete(message.id);
              entry.reject(transcribeError);
            }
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
  const choice = crashLedger.modelChoice();
  const threads = detectThreads();
  updateDebug({
    modelId: choice?.modelId ?? null,
    threads,
    isolated: typeof globalThis.crossOriginIsolated === 'boolean' && globalThis.crossOriginIsolated,
  });
  if (!choice) return;
  if (modelStatus.state === 'idle' || modelStatus.state === 'error') {
    setStatus({ state: 'downloading', percent: 0, approxMb: choice.approxMb });
    startLoadStallTimer();
    try {
      send({ type: 'load', modelId: choice.modelId, threads });
    } catch (error) {
      clearLoadStallTimer();
      const err = error instanceof Error ? error : new Error(String(error));
      recordDebugError(err);
      setStatus({ state: 'error', message: err.message });
    }
  }
}

function transcribeChunk(audio: Float32Array, modelId: string, threads: number): Promise<ChunkResult> {
  const id = nextId++;
  const timeoutMs = chunkTimeoutMs(audio.length);
  return new Promise((resolve, reject) => {
    const entry: PendingRequest = { resolve, reject, timeoutMs, timer: null };
    pending.set(id, entry);
    // Wait until the model finishes downloading before counting transcription runtime.
    if (modelStatus.state !== 'downloading') {
      startChunkTimer(id, entry);
    }
    try {
      send({ type: 'transcribe', id, audio, modelId, threads }, [audio.buffer]);
    } catch (error) {
      clearPendingTimer(entry);
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export interface TranscriptionSession {
  enqueue: (audio: Float32Array) => void;
  finish: () => Promise<string>;
  cancel: () => void;
}

/**
 * Sequential transcription queue for one live dictation session:
 * segments run one at a time in order, silent segments are skipped,
 * and the crash-ledger busy marker spans from the first segment until finish/error/cancel.
 */
export function createTranscriptionSession(): TranscriptionSession {
  const choice = crashLedger.modelChoice();
  if (!choice) {
    throw new DictationError('crash', 'Voice typing is disabled after repeated crashes.');
  }
  const threads = detectThreads();

  let cancelled = false;
  let busyMarked = false;
  let ranModel = false;
  let firstError: Error | null = null;
  const parts: string[] = [];
  let queue: Promise<void> = Promise.resolve();
  let runProcessMs = 0;
  let runAudioMs = 0;

  const clearBusy = (): void => {
    if (busyMarked) {
      crashLedger.clearBusy();
      busyMarked = false;
    }
  };

  return {
    enqueue(audio: Float32Array): void {
      if (cancelled || firstError) return;
      if (audio.length < DICTATION_SAMPLE_RATE / 4) return;
      if (isSilent(audio)) return;

      const audioMs = Math.round((audio.length * 1000) / DICTATION_SAMPLE_RATE);
      queue = queue
        .then(async () => {
          if (cancelled || firstError) return;
          if (!busyMarked) {
            busyMarked = true;
            crashLedger.markBusy();
          }
          ranModel = true;
          const result = await transcribeChunk(audio, choice.modelId, threads);
          if (cancelled) return;
          runProcessMs += result.processMs;
          runAudioMs += audioMs;
          updateDebug({
            lastProcessSeconds: runProcessMs / 1000,
            lastAudioSeconds: runAudioMs / 1000,
          });
          if (result.text) {
            parts.push(result.text);
          }
        })
        .catch((error: unknown) => {
          if (!cancelled && !firstError) {
            firstError = error instanceof Error ? error : new Error(String(error));
          }
          clearBusy();
        });
    },

    async finish(): Promise<string> {
      await queue;
      clearBusy();
      if (cancelled) {
        return '';
      }
      if (firstError) {
        throw firstError;
      }
      if (ranModel) {
        crashLedger.recordSuccess();
      }
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    },

    cancel(): void {
      cancelled = true;
      parts.length = 0;
      clearBusy();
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
