import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkTimeoutMs, DICTATION_SAMPLE_RATE } from './protocol.ts';

test('chunkTimeoutMs is at least 60 s and scales at 6x audio duration above 10 s', () => {
  assert.equal(chunkTimeoutMs(0), 60_000);
  assert.equal(chunkTimeoutMs(5 * DICTATION_SAMPLE_RATE), 60_000);
  assert.equal(chunkTimeoutMs(10 * DICTATION_SAMPLE_RATE), 60_000);
  assert.equal(chunkTimeoutMs(15 * DICTATION_SAMPLE_RATE), 90_000);
  assert.equal(chunkTimeoutMs(25 * DICTATION_SAMPLE_RATE), 150_000);
});
