/**
 * Segments a live 16 kHz mono PCM stream into chunks that keep Moonshine
 * accurate (15–25 s) while transcribing ahead of stop when possible.
 */

import { DICTATION_SAMPLE_RATE } from './protocol';

export const MIN_SEGMENT_SECONDS = 15;
export const MAX_SEGMENT_SECONDS = 25;
export const WINDOW_SECONDS = 0.3;
export const PAUSE_SECONDS = 0.5;
export const MIN_OUTPUT_SECONDS = 0.25;
export const PAUSE_RMS_THRESHOLD = 0.01;

function windowEnergy(samples: Float32Array, start: number, length: number): number {
  let sum = 0;
  const end = start + length;
  for (let i = start; i < end; i += 1) {
    const v = samples[i];
    sum += v * v;
  }
  return sum;
}

function findQuietestCut(
  samples: Float32Array,
  minSamples: number,
  maxSamples: number,
  windowSamples: number,
): number {
  const firstStart = minSamples;
  const lastStart = maxSamples - windowSamples;
  if (lastStart <= firstStart) {
    return maxSamples;
  }

  let sum = windowEnergy(samples, firstStart, windowSamples);
  let bestSum = sum;
  let bestStart = firstStart;

  for (let start = firstStart + 1; start <= lastStart; start += 1) {
    if ((start - firstStart) % 1600 === 0) {
      // Periodically recompute to clear any floating-point subtraction drift.
      sum = windowEnergy(samples, start, windowSamples);
    } else {
      const prev = samples[start - 1];
      const next = samples[start + windowSamples - 1];
      sum += next * next - prev * prev;
    }
    if (sum < bestSum) {
      bestSum = sum;
      bestStart = start;
    }
  }

  return bestStart + Math.floor(windowSamples / 2);
}

function tailRms(chunks: Float32Array[], count: number): number {
  if (count <= 0) return 0;
  let remaining = count;
  let sumSquares = 0;
  for (let c = chunks.length - 1; c >= 0 && remaining > 0; c -= 1) {
    const chunk = chunks[c];
    const take = Math.min(chunk.length, remaining);
    const start = chunk.length - take;
    for (let i = start; i < chunk.length; i += 1) {
      const v = chunk[i];
      sumSquares += v * v;
    }
    remaining -= take;
  }
  return Math.sqrt(sumSquares / count);
}

function concatChunks(chunks: Float32Array[], totalLength: number): Float32Array {
  if (chunks.length === 1 && chunks[0].length === totalLength) {
    return chunks[0];
  }
  const out = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export class AudioSegmenter {
  private readonly minSamples: number;
  private readonly maxSamples: number;
  private readonly windowSamples: number;
  private readonly pauseSamples: number;
  private readonly minOutputSamples: number;
  private chunks: Float32Array[] = [];
  private totalLength = 0;

  constructor(sampleRate = DICTATION_SAMPLE_RATE) {
    this.minSamples = Math.round(MIN_SEGMENT_SECONDS * sampleRate);
    this.maxSamples = Math.round(MAX_SEGMENT_SECONDS * sampleRate);
    this.windowSamples = Math.round(WINDOW_SECONDS * sampleRate);
    this.pauseSamples = Math.round(PAUSE_SECONDS * sampleRate);
    this.minOutputSamples = Math.round(MIN_OUTPUT_SECONDS * sampleRate);
  }

  reset(): void {
    this.chunks = [];
    this.totalLength = 0;
  }

  push(samples: Float32Array): Float32Array[] {
    if (samples.length === 0) return [];
    this.chunks.push(samples);
    this.totalLength += samples.length;

    const emitted: Float32Array[] = [];

    while (this.totalLength >= this.maxSamples) {
      const flat = concatChunks(this.chunks, this.totalLength);
      const cut = findQuietestCut(flat, this.minSamples, this.maxSamples, this.windowSamples);
      const segment = flat.slice(0, cut);
      if (segment.length >= this.minOutputSamples) {
        emitted.push(segment);
      }
      const remainder = flat.slice(cut);
      this.chunks = remainder.length > 0 ? [remainder] : [];
      this.totalLength = remainder.length;
    }

    if (
      this.totalLength >= this.minSamples &&
      tailRms(this.chunks, this.pauseSamples) < PAUSE_RMS_THRESHOLD
    ) {
      const segment = concatChunks(this.chunks, this.totalLength);
      this.chunks = [];
      this.totalLength = 0;
      if (segment.length >= this.minOutputSamples) {
        emitted.push(segment);
      }
    }

    return emitted;
  }

  flush(): Float32Array | null {
    if (this.totalLength < this.minOutputSamples) {
      this.reset();
      return null;
    }
    const segment = concatChunks(this.chunks, this.totalLength);
    this.reset();
    return segment;
  }
}
