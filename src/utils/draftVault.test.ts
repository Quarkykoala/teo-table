import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearDraft, draftKey, loadDraft, saveDraft } from './draftVault.ts';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('saveDraft and loadDraft round-trip text, anonymous flag, and provenance counters', () => {
  const storage = memoryStorage();
  const saved = saveDraft(
    'prompt',
    {
      text: 'What is a small habit that noticeably improved your mornings?',
      anonymous: true,
      composeMs: 14200,
      keystrokes: 63,
      spokenMs: 3200,
      spokenChars: 24,
    },
    storage,
  );

  assert.equal(saved, true);
  assert.deepEqual(loadDraft('prompt', storage), {
    text: 'What is a small habit that noticeably improved your mornings?',
    anonymous: true,
    composeMs: 14200,
    keystrokes: 63,
    spokenMs: 3200,
    spokenChars: 24,
  });
});

test('saveDraft clears storage when text becomes empty', () => {
  const storage = memoryStorage();
  saveDraft(
    'answer:42',
    {
      text: 'Going for a walk before checking my phone.',
      anonymous: false,
      composeMs: 5000,
      keystrokes: 42,
      spokenMs: 0,
      spokenChars: 0,
    },
    storage,
  );
  assert.ok(storage.getItem(draftKey('answer:42')));

  const saved = saveDraft(
    'answer:42',
    {
      text: '',
      anonymous: false,
      composeMs: 0,
      keystrokes: 0,
      spokenMs: 0,
      spokenChars: 0,
    },
    storage,
  );
  assert.equal(saved, false);
  assert.equal(storage.getItem(draftKey('answer:42')), null);
  assert.equal(loadDraft('answer:42', storage), null);
});

test('clearDraft removes only the targeted composer draft', () => {
  const storage = memoryStorage();
  saveDraft(
    'prompt',
    { text: 'Prompt draft', anonymous: false, composeMs: 1000, keystrokes: 12, spokenMs: 0, spokenChars: 0 },
    storage,
  );
  saveDraft(
    'answer:7',
    { text: 'Answer draft', anonymous: true, composeMs: 2000, keystrokes: 12, spokenMs: 0, spokenChars: 0 },
    storage,
  );

  clearDraft('prompt', storage);
  assert.equal(loadDraft('prompt', storage), null);
  assert.equal(loadDraft('answer:7', storage)?.text, 'Answer draft');
});

test('loadDraft ignores corrupt JSON or invalid shapes gracefully', () => {
  const storage = memoryStorage();
  storage.setItem(draftKey('prompt'), '{not-json');
  assert.equal(loadDraft('prompt', storage), null);

  storage.setItem(draftKey('prompt'), JSON.stringify({ text: '', anonymous: true }));
  assert.equal(loadDraft('prompt', storage), null);

  storage.setItem(
    draftKey('prompt'),
    JSON.stringify({ text: 'Valid', anonymous: 'yes', composeMs: -5, keystrokes: NaN }),
  );
  assert.deepEqual(loadDraft('prompt', storage), {
    text: 'Valid',
    anonymous: false,
    composeMs: 0,
    keystrokes: 0,
    spokenMs: 0,
    spokenChars: 0,
  });
});

test('handles throwing storage without throwing', () => {
  const throwingStorage = {
    get length() {
      return 0;
    },
    clear() {},
    getItem() {
      throw new Error('SecurityError');
    },
    key() {
      return null;
    },
    removeItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  } as Storage;

  assert.equal(loadDraft('prompt', throwingStorage), null);
  assert.equal(
    saveDraft(
      'prompt',
      { text: 'hello', anonymous: false, composeMs: 100, keystrokes: 5, spokenMs: 0, spokenChars: 0 },
      throwingStorage,
    ),
    false,
  );
  assert.doesNotThrow(() => clearDraft('prompt', throwingStorage));
});
