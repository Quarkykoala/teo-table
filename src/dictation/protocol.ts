/** Messages and shared timing constants between the page and the dictation worker. */

/** TinyASR expects 16 kHz mono audio. */
export const DICTATION_SAMPLE_RATE = 16_000;

/** Approximate one-time download size of the voice model and speech detector. */
export const MODEL_APPROX_MB = 35;

/** Inactivity limit for model download before reporting a stalled connection. */
export const LOAD_STALL_TIMEOUT_MS = 60_000;

/** How long finishing a recording may take once the person stops talking. */
export function finishTimeoutMs(sampleCount: number, sampleRate = DICTATION_SAMPLE_RATE): number {
  return Math.max(60_000, Math.ceil((6 * sampleCount * 1000) / sampleRate));
}

export type WorkerErrorStage = 'load' | 'transcribe' | 'unhandled';

export type WorkerRequest =
  | { type: 'load'; threads: number }
  | { type: 'start'; id: number; threads: number }
  | { type: 'audio'; id: number; samples: Float32Array }
  | { type: 'stop'; id: number }
  | { type: 'cancel'; id: number };

export type WorkerResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  /** Everything heard so far; later words may still change. */
  | { type: 'partial'; id: number; text: string }
  | { type: 'result'; id: number; text: string; processMs: number }
  | { type: 'error'; id?: number; stage: WorkerErrorStage; message: string };
