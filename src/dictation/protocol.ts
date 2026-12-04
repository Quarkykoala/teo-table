/** Messages and shared timing constants between the page and the dictation worker. */

/** Moonshine expects 16 kHz mono audio. */
export const DICTATION_SAMPLE_RATE = 16_000;

/** Approximate one-time download size for the default Moonshine base q8 model. */
export const MODEL_APPROX_MB = 64;

/** Inactivity limit for model download before reporting a stalled connection. */
export const LOAD_STALL_TIMEOUT_MS = 60_000;

export function chunkTimeoutMs(sampleCount: number, sampleRate = DICTATION_SAMPLE_RATE): number {
  return Math.max(60_000, Math.ceil((6 * sampleCount * 1000) / sampleRate));
}

export type WorkerErrorStage = 'load' | 'transcribe' | 'unhandled';

export type WorkerRequest =
  | { type: 'load'; modelId: string; threads: number }
  | { type: 'transcribe'; id: number; audio: Float32Array; modelId?: string; threads?: number };

export type WorkerResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  | { type: 'result'; id: number; text: string; processMs: number }
  | { type: 'error'; id?: number; stage: WorkerErrorStage; message: string };
