import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, isUnauthorizedError, onUnauthorized, postPrompt } from '../api.ts';

test('onUnauthorized fires on HTTP 401 and avoids raw status codes in fallback message', async () => {
  const originalFetch = globalThis.fetch;
  let unauthorizedCount = 0;
  const unsubscribe = onUnauthorized(() => {
    unauthorizedCount += 1;
  });

  globalThis.fetch = (async () =>
    new Response('', {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        postPrompt({
          text: 'Hello wall',
          anonymous: false,
          composeMs: 1200,
          keystrokes: 10,
        }),
      (err: unknown) => {
        assert.equal(isUnauthorizedError(err), true);
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 401);
        assert.ok(!err.message.includes('401'), 'user-facing error must not include raw status code');
        return true;
      },
    );
    assert.equal(unauthorizedCount, 1);
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
  }
});

test('non-401 errors do not trigger onUnauthorized and hide raw status codes', async () => {
  const originalFetch = globalThis.fetch;
  let unauthorizedCount = 0;
  const unsubscribe = onUnauthorized(() => {
    unauthorizedCount += 1;
  });

  globalThis.fetch = (async () =>
    new Response('', {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        postPrompt({
          text: 'Hello wall',
          anonymous: false,
          composeMs: 1200,
          keystrokes: 10,
        }),
      (err: unknown) => {
        assert.equal(isUnauthorizedError(err), false);
        assert.ok(err instanceof ApiError);
        assert.ok(!err.message.includes('503'), 'user-facing error must not include raw status code');
        return true;
      },
    );
    assert.equal(unauthorizedCount, 0);
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
  }
});
