import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { ApiError, DEFAULT_TIMEOUT_MS, request } from './api.ts';

const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
});

describe('request() timeouts and AbortSignal handling', () => {
  test('defaults to 15000 ms timeout and clears timer on success', async () => {
    const scheduledDelays: number[] = [];
    const clearedTimers: unknown[] = [];

    globalThis.setTimeout = ((fn: (...args: unknown[]) => void, delay?: number) => {
      scheduledDelays.push(delay ?? 0);
      return originalSetTimeout(fn, delay);
    }) as typeof setTimeout;

    globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
      clearedTimers.push(id);
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      assert.ok(init?.signal instanceof AbortSignal, 'fetch should receive an AbortSignal');
      assert.equal(init.signal.aborted, false);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const result = await request<{ ok: boolean }>('/api/wall?limit=20');
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(scheduledDelays, [DEFAULT_TIMEOUT_MS]);
    assert.equal(DEFAULT_TIMEOUT_MS, 15_000);
    assert.equal(clearedTimers.length, 1);
  });

  test('aborts stalled fetch after timeoutMs and throws ApiError with status 408', async () => {
    let observedSignal: AbortSignal | undefined;

    globalThis.fetch = ((_input: unknown, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    }) as typeof fetch;

    await assert.rejects(
      () => request('/api/wall?limit=20', { timeoutMs: 25 }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 408);
        assert.equal(err.message, 'The request timed out. Please try again.');
        return true;
      },
    );

    assert.equal(observedSignal?.aborted, true);
  });

  test('keeps timeout active through response.text() body read', async () => {
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      return {
        ok: true,
        status: 200,
        text: () =>
          new Promise<string>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Body read aborted.', 'AbortError'));
            });
          }),
      } as unknown as Response;
    }) as typeof fetch;

    await assert.rejects(
      () => request('/api/wall?limit=20', { timeoutMs: 25 }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 408);
        assert.equal(err.message, 'The request timed out. Please try again.');
        return true;
      },
    );
  });

  test('forwards caller-provided AbortSignal and cleans up listener and timer in finally', async () => {
    const callerController = new AbortController();
    let removeCalls = 0;
    const origRemove = callerController.signal.removeEventListener.bind(callerController.signal);
    callerController.signal.removeEventListener = ((...args: Parameters<typeof origRemove>) => {
      removeCalls += 1;
      return origRemove(...args);
    }) as typeof origRemove;

    let clearedCount = 0;
    globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    globalThis.fetch = ((_input: unknown, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted by caller', 'AbortError'));
        });
      });
    }) as typeof fetch;

    const pending = request('/api/wall?limit=20', {
      signal: callerController.signal,
      timeoutMs: 5_000,
    });
    callerController.abort();

    await assert.rejects(
      () => pending,
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 0);
        return true;
      },
    );

    assert.equal(clearedCount, 1);
    assert.equal(removeCalls, 1);
  });

  test('handles already-aborted caller signal without scheduling a timeout timer', async () => {
    const callerController = new AbortController();
    callerController.abort();

    let timersScheduled = 0;
    globalThis.setTimeout = ((fn: (...args: unknown[]) => void, delay?: number) => {
      timersScheduled += 1;
      return originalSetTimeout(fn, delay);
    }) as typeof setTimeout;

    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      assert.equal(init?.signal?.aborted, true);
      throw new DOMException('Already aborted', 'AbortError');
    }) as typeof fetch;

    await assert.rejects(
      () => request('/api/me', { signal: callerController.signal }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 0);
        return true;
      },
    );

    assert.equal(timersScheduled, 0);
  });

  test('distinguishes network errors (status 0) and HTTP errors (status 500) from timeouts', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await assert.rejects(
      () => request('/api/me', { timeoutMs: 5_000 }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 0);
        return true;
      },
    );

    globalThis.fetch = (async () => {
      return new Response(JSON.stringify({ error: 'Database unavailable' }), { status: 500 });
    }) as typeof fetch;

    await assert.rejects(
      () => request('/api/auth/signout', { method: 'POST', body: '{}' }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 500);
        assert.equal(err.message, 'Database unavailable');
        return true;
      },
    );
  });
});
