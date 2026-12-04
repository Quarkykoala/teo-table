/**
 * Streaming linear resampler for converting Web Audio native sample rates
 * (typically 44.1 kHz or 48 kHz) to Moonshine's 16 kHz mono input.
 */

import { DICTATION_SAMPLE_RATE } from './protocol';

export class LinearResampler {
  private readonly inputRate: number;
  private readonly targetRate: number;
  private offset = 0;
  private outputCount = 0;
  private prevSample = 0;

  constructor(inputRate: number, targetRate = DICTATION_SAMPLE_RATE) {
    if (!Number.isFinite(inputRate) || inputRate <= 0) {
      throw new RangeError(`Invalid input sample rate: ${inputRate}`);
    }
    if (!Number.isFinite(targetRate) || targetRate <= 0) {
      throw new RangeError(`Invalid target sample rate: ${targetRate}`);
    }
    this.inputRate = inputRate;
    this.targetRate = targetRate;
  }

  reset(): void {
    this.offset = 0;
    this.outputCount = 0;
    this.prevSample = 0;
  }

  process(block: Float32Array): Float32Array {
    if (block.length === 0) {
      return new Float32Array(0);
    }
    if (this.inputRate === this.targetRate) {
      this.offset += block.length;
      this.outputCount += block.length;
      this.prevSample = block[block.length - 1];
      return block.slice();
    }

    const endOffset = this.offset + block.length;
    const maxOut = Math.ceil((block.length * this.targetRate) / this.inputRate) + 2;
    const out = new Float32Array(maxOut);
    let written = 0;

    while (true) {
      // Compute global position from integer outputCount so block-by-block matches one-shot exactly.
      const globalPos = (this.outputCount * this.inputRate) / this.targetRate;
      const globalIdx = Math.floor(globalPos);
      if (globalIdx + 1 >= endOffset) break;

      const localIdx = globalIdx - this.offset;
      const s0 = localIdx === -1 ? this.prevSample : block[localIdx];
      const s1 = block[localIdx + 1];
      const frac = globalPos - globalIdx;
      out[written++] = s0 + frac * (s1 - s0);
      this.outputCount += 1;
    }

    this.prevSample = block[block.length - 1];
    this.offset = endOffset;
    return written === out.length ? out : out.slice(0, written);
  }
}

export function resampleLinear(
  input: Float32Array,
  inputRate: number,
  targetRate = DICTATION_SAMPLE_RATE,
): Float32Array {
  return new LinearResampler(inputRate, targetRate).process(input);
}
