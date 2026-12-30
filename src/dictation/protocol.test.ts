import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishTimeoutMs, DICTATION_SAMPLE_RATE } from './protocol.ts';

test('finishTimeoutMs is at least 60 s and scales at 6x audio duration above 10 s', () => {
  assert.equal(finishTimeoutMs(0), 60_000);
  assert.equal(finishTimeoutMs(5 * DICTATION_SAMPLE_RATE), 60_000);
  assert.equal(finishTimeoutMs(10 * DICTATION_SAMPLE_RATE), 60_000);
  assert.equal(finishTimeoutMs(15 * DICTATION_SAMPLE_RATE), 90_000);
  assert.equal(finishTimeoutMs(25 * DICTATION_SAMPLE_RATE), 150_000);
});
