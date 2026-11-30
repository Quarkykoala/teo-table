import assert from 'node:assert/strict';
import { test } from 'node:test';
import { typedUnits } from './useComposeStats.ts';

test('typed characters count by length, including swipe/autocorrect words', () => {
  assert.equal(typedUnits('insertText', 'a'), 1);
  assert.equal(typedUnits('insertText', 'hello'), 5);
  assert.equal(typedUnits('insertReplacementText', 'tomorrow'), 8);
  assert.equal(typedUnits('insertCompositionText', null), 1);
  assert.equal(typedUnits('insertLineBreak', null), 1);
});

test('pasted or dropped text never counts as typing', () => {
  assert.equal(typedUnits('insertFromPaste', 'a long pasted paragraph'), 0);
  assert.equal(typedUnits('insertFromDrop', 'dropped text'), 0);
  assert.equal(typedUnits('insertFromYank', 'yanked'), 0);
});

test('deletions and unknown input still count as working on the text', () => {
  assert.equal(typedUnits('deleteContentBackward', null), 1);
  assert.equal(typedUnits(undefined, undefined), 1);
});
