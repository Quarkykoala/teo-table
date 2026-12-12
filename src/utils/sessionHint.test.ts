import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SESSION_HINT_KEY,
  readSessionHint,
  shouldShowHero,
  writeSessionHint,
} from './sessionHint.ts';

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

test('readSessionHint returns true only when tt-signed-in is "1"', () => {
  assert.equal(readSessionHint(memoryStorage()), false);
  assert.equal(readSessionHint(memoryStorage({ [SESSION_HINT_KEY]: '0' })), false);
  assert.equal(readSessionHint(memoryStorage({ [SESSION_HINT_KEY]: 'true' })), false);
  assert.equal(readSessionHint(memoryStorage({ [SESSION_HINT_KEY]: '1' })), true);
});

test('writeSessionHint persists "1" on sign-in and removes key on sign-out', () => {
  const storage = memoryStorage();
  writeSessionHint(true, storage);
  assert.equal(storage.getItem(SESSION_HINT_KEY), '1');
  assert.equal(readSessionHint(storage), true);

  writeSessionHint(false, storage);
  assert.equal(storage.getItem(SESSION_HINT_KEY), null);
  assert.equal(readSessionHint(storage), false);
});

test('restricted storage errors default safely without throwing', () => {
  const throwingStorage = {
    getItem(): string | null {
      throw new Error('SecurityError');
    },
    setItem(): void {
      throw new Error('QuotaExceededError');
    },
    removeItem(): void {
      throw new Error('SecurityError');
    },
  };

  assert.equal(readSessionHint(throwingStorage), false);
  assert.doesNotThrow(() => writeSessionHint(true, throwingStorage));
  assert.doesNotThrow(() => writeSessionHint(false, throwingStorage));
});

test('shouldShowHero uses likelySignedIn while me is null and me.signedIn once loaded', () => {
  assert.equal(shouldShowHero(null, false), true);
  assert.equal(shouldShowHero(null, true), false);
  assert.equal(shouldShowHero({ signedIn: false }, false), true);
  assert.equal(shouldShowHero({ signedIn: false }, true), true);
  assert.equal(shouldShowHero({ signedIn: true }, true), false);
  assert.equal(shouldShowHero({ signedIn: true }, false), false);
});
