/** Messages between the page and the dictation worker. */

/**
 * Moonshine base (English): ~64 MB quantized, fast on short clips because its
 * cost scales with clip length. Swap for 'onnx-community/whisper-base' for
 * multilingual / heavier accents (slower: always processes a 30 s window).
 */
export const DICTATION_MODEL = 'onnx-community/moonshine-base-ONNX';

/** Moonshine and Whisper both expect 16 kHz mono audio. */
export const DICTATION_SAMPLE_RATE = 16_000;

export type WorkerRequest =
  | { type: 'load' }
  | { type: 'transcribe'; id: number; audio: Float32Array };

export type WorkerResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'result'; id: number; text: string }
  | { type: 'error'; id?: number; message: string };
