import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WelcomeStrip } from './WelcomeStrip.tsx';
import {
  clearWelcomePending,
  isWelcomePending,
  markWelcomePending,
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

test('the first action leads to the map and the Wall stays available, even without a daily thread', () => {
  const welcome = (hasPrompts: boolean, hasDailyPrompt: boolean) => renderToStaticMarkup(createElement(WelcomeStrip, {
    displayName: 'Jo', hasPrompts, hasDailyPrompt,
    onMakeMap: () => {}, onAnswerQuestion: () => {}, onDismiss: () => {},
  }));
  const withDaily = welcome(true, true);
  assert.match(withDaily, /three questions.*nightly drop/);
  assert.match(withDaily, /button-primary[^>]*>Make my Identity Map<.*Answer today’s prompt/);
  assert.match(withDaily, /Dismiss welcome message/);
  assert.match(welcome(true, false), /Answer a question/);
  assert.match(welcome(false, false), /Ask a question/);
});
