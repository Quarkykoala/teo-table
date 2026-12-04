import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DICTATION_SAMPLE_RATE } from './protocol.ts';
import { AudioSegmenter, MAX_SEGMENT_SECONDS } from './segmenter.ts';

function speech(seconds: number, amplitude = 0.25): Float32Array {
  const length = Math.round(seconds * DICTATION_SAMPLE_RATE);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / DICTATION_SAMPLE_RATE);
  }
  return out;
}

function concatSegments(segments: Float32Array[]): Float32Array {
  const total = segments.reduce((sum, s) => sum + s.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const segment of segments) {
    out.set(segment, offset);
    offset += segment.length;
  }
  return out;
}

test('cut position lands in a silent gap placed between 15 and 25 s', () => {
  const gapStart = 18 * DICTATION_SAMPLE_RATE;
  const gapEnd = 19 * DICTATION_SAMPLE_RATE;
  const input = speech(26);
  input.fill(0, gapStart, gapEnd);

  const segmenter = new AudioSegmenter(DICTATION_SAMPLE_RATE);
  const segments = segmenter.push(input);
  assert.equal(segments.length, 1);
  const cut = segments[0].length;
  assert.ok(cut >= gapStart && cut <= gapEnd, `cut ${cut} not inside gap [${gapStart}, ${gapEnd}]`);
});

test('no segment exceeds 25 s and concatenating segments reproduces the input exactly', () => {
  const maxSamples = MAX_SEGMENT_SECONDS * DICTATION_SAMPLE_RATE;
  const input = speech(62);
  // Add a couple of quiet gaps so cuts happen at predictable places, plus speech throughout.
  input.fill(0, 17 * DICTATION_SAMPLE_RATE, 18 * DICTATION_SAMPLE_RATE);
  input.fill(0, 39 * DICTATION_SAMPLE_RATE, 40 * DICTATION_SAMPLE_RATE);

  const segmenter = new AudioSegmenter(DICTATION_SAMPLE_RATE);
  const out: Float32Array[] = [];
  const blockSize = 1600; // 100 ms blocks
  for (let offset = 0; offset < input.length; offset += blockSize) {
    const chunk = input.subarray(offset, Math.min(input.length, offset + blockSize));
    out.push(...segmenter.push(chunk));
  }
  const tail = segmenter.flush();
  if (tail) out.push(tail);

  assert.ok(out.length >= 3);
  for (const segment of out) {
    assert.ok(segment.length <= maxSamples, `segment exceeded 25 s: ${segment.length}`);
  }
  assert.deepEqual(concatSegments(out), input);
});

test('early cut triggers when buffer >= 15 s and last 500 ms is quiet', () => {
  const segmenter = new AudioSegmenter(DICTATION_SAMPLE_RATE);
  const first16s = speech(16);
  assert.deepEqual(segmenter.push(first16s), []);

  const pause = new Float32Array(Math.round(0.5 * DICTATION_SAMPLE_RATE));
  pause.fill(0.002); // RMS 0.002 < 0.01
  const emitted = segmenter.push(pause);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].length, first16s.length + pause.length);
  assert.equal(segmenter.flush(), null);
});

test('flush drops remainders under 250 ms', () => {
  const segmenter = new AudioSegmenter(DICTATION_SAMPLE_RATE);
  segmenter.push(speech(0.2));
  assert.equal(segmenter.flush(), null);
});
