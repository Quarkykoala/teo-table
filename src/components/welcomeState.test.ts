import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearWelcomePending,
  isWelcomePending,
  markWelcomePending,
  welcomeSubtitle,
  type StorageLike,
} from './welcomeState.ts';

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test('welcome state persists across reloads until cleared', () => {
  const storage = memoryStorage();
  assert.equal(isWelcomePending(storage), false);

  markWelcomePending(storage);
  assert.equal(isWelcomePending(storage), true);

  // Simulates a browser refresh reading from the same sessionStorage.
  assert.equal(isWelcomePending(storage), true);

  clearWelcomePending(storage);
  assert.equal(isWelcomePending(storage), false);
});

test('welcome state handles unavailable or throwing storage safely', () => {
  const broken: StorageLike = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };

  assert.doesNotThrow(() => markWelcomePending(broken));
  assert.equal(isWelcomePending(broken), false);
  assert.doesNotThrow(() => clearWelcomePending(broken));
  assert.equal(isWelcomePending(null), false);
});

test('welcomeSubtitle formats invite counts cleanly', () => {
  assert.equal(
    welcomeSubtitle(3),
    'Your passkey is ready. Start by answering a question below, or share one of your 3 invites.',
  );
  assert.equal(
    welcomeSubtitle(1),
    'Your passkey is ready. Start by answering a question below, or share your invite.',
  );
  assert.equal(
    welcomeSubtitle(0),
    'Your passkey is ready. Start by answering a question below.',
  );
});
