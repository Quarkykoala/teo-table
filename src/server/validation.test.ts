import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  MAX_COMPOSE_MS,
  minimumKeystrokes,
  parseBefore,
  parseLimit,
  validateAnonymous,
  validateComposeMs,
  validateDisplayName,
  validateItemType,
  validateKeystrokes,
  validatePost,
  validateText,
} from './validation.ts';

describe('text length rules', () => {
  test('prompts must be 2..280 characters after trimming', () => {
    assert.equal(validateText('', 'prompt').ok, false);
    assert.equal(validateText('x', 'prompt').ok, false);
    assert.equal(validateText('   x   ', 'prompt').ok, false);

    const minimum = validateText('  hi  ', 'prompt');
    assert.equal(minimum.ok, true);
    assert.deepEqual(minimum.ok ? minimum.value : null, 'hi');

    assert.equal(validateText('a'.repeat(280), 'prompt').ok, true);
    assert.equal(validateText('a'.repeat(281), 'prompt').ok, false);
    assert.equal(validateText(42, 'prompt').ok, false);
  });

  test('answers must be 2..2000 characters after trimming', () => {
    assert.equal(validateText('x', 'answer').ok, false);
    assert.equal(validateText('a'.repeat(2000), 'answer').ok, true);
    assert.equal(validateText('a'.repeat(2001), 'answer').ok, false);
    assert.equal(validateText(null, 'answer').ok, false);
  });
});

describe('keystroke ratio', () => {
  test('minimum is half the trimmed length, rounded up', () => {
    assert.equal(minimumKeystrokes('hi'), 1);
    assert.equal(minimumKeystrokes('hello'), 3);
    assert.equal(minimumKeystrokes('a'.repeat(280)), 140);
  });

  test('pasted or injected text is rejected', () => {
    const text = 'Twelve chars'; // length 12 -> minimum 6
    assert.equal(validateKeystrokes(text.length, text).ok, true);
    assert.equal(validateKeystrokes(5, text).ok, false);
    assert.equal(validateKeystrokes(6, text).ok, true);
    assert.equal(validateKeystrokes(4.5, text).ok, false);
    assert.equal(validateKeystrokes(-1, text).ok, false);
    assert.equal(validateKeystrokes('100', text).ok, false);
  });
});

describe('composeMs rules', () => {
  test('accepts 0..24h integers only', () => {
    assert.equal(validateComposeMs(0).ok, true);
    assert.equal(validateComposeMs(MAX_COMPOSE_MS).ok, true);
    assert.equal(validateComposeMs(MAX_COMPOSE_MS + 1).ok, false);
    assert.equal(validateComposeMs(-1).ok, false);
    assert.equal(validateComposeMs(1.5).ok, false);
    assert.equal(validateComposeMs('3000').ok, false);
    assert.equal(validateComposeMs(undefined).ok, false);
  });
});

describe('anonymous flag', () => {
  test('defaults to false and coerces strictly', () => {
    assert.deepEqual(validateAnonymous(undefined), { ok: true, value: false });
    assert.deepEqual(validateAnonymous(null), { ok: true, value: false });
    assert.deepEqual(validateAnonymous(true), { ok: true, value: true });
    assert.deepEqual(validateAnonymous(false), { ok: true, value: false });
    assert.equal(validateAnonymous('true').ok, false);
    assert.equal(validateAnonymous(1).ok, false);
  });
});

describe('validatePost', () => {
  test('builds a PostInput from a valid body', () => {
    const result = validatePost(
      { text: '  A question worth asking?  ', anonymous: true, composeMs: 12_000, keystrokes: 24 },
      'prompt',
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.text, 'A question worth asking?');
      assert.equal(result.value.anonymous, true);
      assert.equal(result.value.composeMs, 12_000);
      assert.equal(result.value.keystrokes, 24);
    }
  });

  test('rejects bad bodies with a readable error', () => {
    const short = validatePost({ text: 'x', keystrokes: 10, composeMs: 10 }, 'prompt');
    assert.equal(short.ok, false);
    if (!short.ok) {
      assert.match(short.error, /between 2 and 280/);
    }

    const pasted = validatePost(
      { text: 'This was pasted in from somewhere else.', keystrokes: 3, composeMs: 10 },
      'prompt',
    );
    assert.equal(pasted.ok, false);

    const badAnonymous = validatePost(
      { text: 'A fine question?', anonymous: 'yes', keystrokes: 16, composeMs: 10 },
      'prompt',
    );
    assert.equal(badAnonymous.ok, false);

    assert.equal(validatePost(undefined, 'answer').ok, false);
    assert.equal(validatePost([], 'answer').ok, false);
  });
});

describe('display names and report fields', () => {
  test('display name is trimmed and limited to 40 characters', () => {
    const name = validateDisplayName('  Ada Lovelace  ');
    assert.deepEqual(name, { ok: true, value: 'Ada Lovelace' });
    assert.equal(validateDisplayName('   ').ok, false);
    assert.equal(validateDisplayName('a'.repeat(41)).ok, false);
    assert.equal(validateDisplayName(7).ok, false);
  });

  test('item type must be prompt or answer', () => {
    assert.deepEqual(validateItemType('prompt'), { ok: true, value: 'prompt' });
    assert.deepEqual(validateItemType('answer'), { ok: true, value: 'answer' });
    assert.equal(validateItemType('user').ok, false);
    assert.equal(validateItemType(undefined).ok, false);
  });
});

describe('wall query parsing', () => {
  test('limit defaults to 20 and clamps to 1..50', () => {
    assert.equal(parseLimit(undefined), 20);
    assert.equal(parseLimit(''), 20);
    assert.equal(parseLimit('abc'), 20);
    assert.equal(parseLimit('0'), 1);
    assert.equal(parseLimit('-5'), 1);
    assert.equal(parseLimit('3'), 3);
    assert.equal(parseLimit('999'), 50);
  });

  test('before is an optional positive integer', () => {
    assert.deepEqual(parseBefore(undefined), { ok: true, value: undefined });
    assert.deepEqual(parseBefore(''), { ok: true, value: undefined });
    assert.deepEqual(parseBefore('12'), { ok: true, value: 12 });
    assert.equal(parseBefore('abc').ok, false);
    assert.equal(parseBefore('0').ok, false);
    assert.equal(parseBefore('1.5').ok, false);
  });
});
