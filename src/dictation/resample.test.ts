import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DICTATION_SAMPLE_RATE } from './protocol.ts';
import { LinearResampler, resampleLinear } from './resample.ts';

function sineWave(sampleRate: number, durationSec: number, freqHz: number): Float32Array {
  const length = Math.round(sampleRate * durationSec);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

test('output length is approximately input * 16000 / rate', () => {
  for (const rate of [48_000, 44_100, 32_000, 22_050, 16_000]) {
    const input = new Float32Array(rate); // 1 second
    const output = resampleLinear(input, rate, DICTATION_SAMPLE_RATE);
    const expected = (input.length * DICTATION_SAMPLE_RATE) / rate;
    assert.ok(
      Math.abs(output.length - expected) <= 2,
      `rate ${rate}: got ${output.length}, expected ~${expected}`,
    );
  }
});

test('a sine wave stays a sine wave after resampling', () => {
  const inputRate = 48_000;
  const freqHz = 440;
  const input = sineWave(inputRate, 0.5, freqHz);
  const output = resampleLinear(input, inputRate, DICTATION_SAMPLE_RATE);

  // Skip first/last few samples and verify each sample matches sin(2*pi*f*t).
  let maxError = 0;
  for (let i = 0; i < output.length; i += 1) {
    const expected = Math.sin((2 * Math.PI * freqHz * i) / DICTATION_SAMPLE_RATE);
    const err = Math.abs(output[i] - expected);
    if (err > maxError) maxError = err;
  }
  assert.ok(maxError < 0.01, `max sine error too large: ${maxError}`);
});

test('block-by-block output equals one-shot output across arbitrary block sizes', () => {
  for (const rate of [48_000, 44_100, 24_000, 16_000]) {
    const input = sineWave(rate, 0.25, 330);
    const oneShot = resampleLinear(input, rate, DICTATION_SAMPLE_RATE);

    const streaming = new LinearResampler(rate, DICTATION_SAMPLE_RATE);
    const chunks: Float32Array[] = [];
    const blockSizes = [128, 1, 7, 513, 128, 256];
    let offset = 0;
    let b = 0;
    while (offset < input.length) {
      const size = blockSizes[b % blockSizes.length];
      b += 1;
      chunks.push(streaming.process(input.subarray(offset, Math.min(input.length, offset + size))));
      offset += size;
    }

    const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
    const combined = new Float32Array(totalLen);
    let pos = 0;
    for (const chunk of chunks) {
      combined.set(chunk, pos);
      pos += chunk.length;
    }

    assert.deepEqual(combined, oneShot, `mismatch at inputRate=${rate}`);
  }
});
