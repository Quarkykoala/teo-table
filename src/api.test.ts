import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import {
  ApiError,
  DEFAULT_TIMEOUT_MS,
  getCurrentTable,
  joinTable,
  leaveTableQueue,
  reportTable,
  request,
  sendTableDraft,
  submitTableAnswer,
  updateCountry,
} from './api.ts';

const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
});

interface RecordedCall {
  input: unknown;
  init?: RequestInit;
}

function recordFetch(payload: unknown): RecordedCall[] {
  const calls: RecordedCall[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    calls.push({ input, init });
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;
  return calls;
}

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

describe('table for two API helpers', () => {
  test('joinTable POSTs to /api/tables/join and returns the join status', async () => {
    const calls = recordFetch({ status: 'waiting' });

    const result = await joinTable();

    assert.deepEqual(result, { status: 'waiting' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].input, '/api/tables/join');
    assert.equal(calls[0].init?.method, 'POST');
    assert.equal(calls[0].init?.body, '{}');
  });

  test('joinTable returns a seated table and sends no table id in the path', async () => {
    const table = { id: 'table-1', prompt: 'What is for dinner?' };
    const calls = recordFetch({ status: 'seated', table });

    const result = await joinTable();

    assert.deepEqual(result, { status: 'seated', table });
    assert.equal(calls[0].input, '/api/tables/join');
    assert.equal(calls[0].init?.method, 'POST');
  });

  test('leaveTableQueue DELETEs /api/tables/queue without a body', async () => {
    const calls = recordFetch({ left: true });

    const result = await leaveTableQueue();

    assert.deepEqual(result, { left: true });
    assert.equal(calls[0].input, '/api/tables/queue');
    assert.equal(calls[0].init?.method, 'DELETE');
    assert.equal(calls[0].init?.body, undefined);
  });

  test('getCurrentTable GETs /api/tables/current without a body', async () => {
    const payload = { status: 'seated', table: { id: 'table-1' } };
    const calls = recordFetch(payload);

    const result = await getCurrentTable();

    assert.deepEqual(result, payload);
    assert.equal(calls[0].input, '/api/tables/current');
    assert.equal(calls[0].init?.method ?? 'GET', 'GET');
    assert.equal(calls[0].init?.body, undefined);
  });

  test('sendTableDraft POSTs { text } to the encoded table draft path and returns the meter', async () => {
    const calls = recordFetch({ meter: 40 });

    const result = await sendTableDraft('table/one', 'hello there');

    assert.deepEqual(result, { meter: 40 });
    assert.equal(calls[0].input, '/api/tables/table%2Fone/draft');
    assert.equal(calls[0].init?.method, 'POST');
    assert.equal(calls[0].init?.body, JSON.stringify({ text: 'hello there' }));
  });

  test('sendTableDraft accepts a null meter while the texts are still short', async () => {
    const calls = recordFetch({ meter: null });

    const result = await sendTableDraft('table-1', 'hi');

    assert.deepEqual(result, { meter: null });
    assert.equal(calls[0].input, '/api/tables/table-1/draft');
    assert.equal(calls[0].init?.body, JSON.stringify({ text: 'hi' }));
  });

  test('submitTableAnswer POSTs the answer fields to the encoded answer path and returns the table', async () => {
    const table = { id: 'table/one', revealed: false };
    const calls = recordFetch({ table });
    const input = { body: 'My answer', composeMs: 12000, keystrokes: 9, spokenChars: 4 };

    const result = await submitTableAnswer('table/one', input);

    assert.deepEqual(result, { table });
    assert.equal(calls[0].input, '/api/tables/table%2Fone/answer');
    assert.equal(calls[0].init?.method, 'POST');
    assert.equal(calls[0].init?.body, JSON.stringify(input));
  });

  test('reportTable POSTs to the encoded report path and returns { reported: true }', async () => {
    const calls = recordFetch({ reported: true });

    const result = await reportTable('table-1');

    assert.deepEqual(result, { reported: true });
    assert.equal(calls[0].input, '/api/tables/table-1/report');
    assert.equal(calls[0].init?.method, 'POST');
    assert.equal(calls[0].init?.body, '{}');
  });
});

describe('updateCountry()', () => {
  test('sets the member country via POST /api/me', async () => {
    const payload = { signedIn: true, displayName: 'Ada', invitesLeft: 2, country: 'JP' };
    const calls = recordFetch(payload);

    const result = await updateCountry('JP');

    assert.deepEqual(result, payload);
    assert.equal(calls[0].input, '/api/me');
    assert.equal(calls[0].init?.method, 'POST');
    assert.equal(calls[0].init?.body, JSON.stringify({ country: 'JP' }));
  });

  test('clears the member country by sending null', async () => {
    const payload = { signedIn: true, displayName: 'Ada', invitesLeft: 2, country: null };
    const calls = recordFetch(payload);

    const result = await updateCountry(null);

    assert.deepEqual(result, payload);
    assert.equal(calls[0].input, '/api/me');
    assert.equal(calls[0].init?.method, 'POST');
    assert.equal(calls[0].init?.body, JSON.stringify({ country: null }));
  });
});
