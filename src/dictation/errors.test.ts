import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DictationError, dictationErrorMessage } from './errors.ts';

test('DictationError preserves kind and message', () => {
  const withMessage = new DictationError('download', 'network down');
  assert.equal(withMessage.kind, 'download');
  assert.equal(withMessage.message, 'network down');
  assert.equal(withMessage.name, 'DictationError');
  assert.ok(withMessage instanceof Error);

  const defaultMessage = new DictationError('stalled');
  assert.equal(defaultMessage.kind, 'stalled');
  assert.equal(defaultMessage.message, 'stalled');
});

test('dictationErrorMessage maps each DictationErrorKind to its message', () => {
  assert.equal(
    dictationErrorMessage(new DictationError('download')),
    'Couldn’t download the voice model. Check your connection and try again.',
  );
  assert.equal(
    dictationErrorMessage(new DictationError('stalled')),
    'The voice model download stopped. Check your connection and try again.',
  );
  assert.equal(
    dictationErrorMessage(new DictationError('crash'), 0),
    'Voice typing stopped unexpectedly on this device. Try again, or type instead.',
  );
  assert.equal(
    dictationErrorMessage(new DictationError('crash'), 1),
    'Voice typing stopped unexpectedly on this device. Try again, or type instead.',
  );
  assert.equal(
    dictationErrorMessage(new DictationError('crash'), 2),
    'Voice typing isn’t working on this device. Please type instead.',
  );
  assert.equal(
    dictationErrorMessage(new DictationError('timeout')),
    'Transcribing took too long. Try a shorter recording, or type instead.',
  );
  assert.equal(
    dictationErrorMessage(new DictationError('decode')),
    'Couldn’t read the recording. Try again.',
  );
  assert.equal(
    dictationErrorMessage(new DictationError('unsupported')),
    'Voice typing isn’t supported in this browser.',
  );
});

test('dictationErrorMessage keeps the generic fallback for unknown errors', () => {
  const fallback = 'Could not transcribe that. Try again, or type instead.';
  assert.equal(dictationErrorMessage(new Error('unexpected')), fallback);
  assert.equal(dictationErrorMessage('boom'), fallback);
  assert.equal(dictationErrorMessage(null), fallback);
});
