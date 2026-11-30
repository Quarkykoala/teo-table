import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCraft, formatSpokenTime } from './time.ts';

test('spoken posts show how long the person talked', () => {
  assert.equal(formatSpokenTime(12_300), 'spoken in 12 sec');
  assert.equal(formatSpokenTime(200), 'spoken in 1 sec');
  assert.equal(formatSpokenTime(150_000), 'spoken in 3 min');
});

test('the meta line says typed, spoken, or both', () => {
  assert.equal(formatCraft({ inputMethod: 'typed', composeMs: 180_000 }), 'written in 3 min');
  assert.equal(formatCraft({ inputMethod: 'spoken', composeMs: 90_000, spokenMs: 40_000 }), 'spoken in 40 sec');
  assert.equal(formatCraft({ inputMethod: 'mixed', composeMs: 180_000, spokenMs: 20_000 }), 'spoken & written in 3 min');
  // Posts from before dictation existed have no inputMethod.
  assert.equal(formatCraft({ composeMs: 10_000 }), 'written in under a minute');
});
