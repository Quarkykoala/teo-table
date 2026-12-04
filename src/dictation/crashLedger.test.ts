import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BASE_MODEL_APPROX_MB,
  BASE_MODEL_ID,
  BUSY_MARKER_KEY,
  chooseModelForCrashes,
  CRASH_COUNT_KEY,
  createCrashLedger,
  TINY_MODEL_APPROX_MB,
  TINY_MODEL_ID,
  type StorageLike,
} from './crashLedger.ts';

class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

test('init with marker found increments crash count and clears the marker', () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();

  session.setItem(BUSY_MARKER_KEY, '1');
  const first = createCrashLedger({ session, local });
  assert.equal(first.crashes(), 1);
  assert.equal(local.getItem(CRASH_COUNT_KEY), '1');
  assert.equal(session.getItem(BUSY_MARKER_KEY), null);

  session.setItem(BUSY_MARKER_KEY, '1');
  const second = createCrashLedger({ session, local });
  assert.equal(second.crashes(), 2);
  assert.equal(local.getItem(CRASH_COUNT_KEY), '2');
  assert.equal(session.getItem(BUSY_MARKER_KEY), null);
});

test('init without marker leaves crash count unchanged', () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();

  const ledger = createCrashLedger({ session, local });
  assert.equal(ledger.crashes(), 0);
  assert.equal(local.getItem(CRASH_COUNT_KEY), null);
});

test('model choice steps down from base to tiny to disabled across 0 / 1 / 2 crashes', () => {
  assert.deepEqual(chooseModelForCrashes(0), {
    modelId: BASE_MODEL_ID,
    approxMb: BASE_MODEL_APPROX_MB,
  });
  assert.deepEqual(chooseModelForCrashes(1), {
    modelId: TINY_MODEL_ID,
    approxMb: TINY_MODEL_APPROX_MB,
  });
  assert.equal(chooseModelForCrashes(2), null);
  assert.equal(chooseModelForCrashes(5), null);
});

test('markBusy and clearBusy manage the session marker for normal completions', () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  const ledger = createCrashLedger({ session, local });

  ledger.markBusy();
  assert.equal(session.getItem(BUSY_MARKER_KEY), '1');

  ledger.clearBusy();
  assert.equal(session.getItem(BUSY_MARKER_KEY), null);

  const next = createCrashLedger({ session, local });
  assert.equal(next.crashes(), 0);
});

test('recordSuccess resets crash count to 0', () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  session.setItem(BUSY_MARKER_KEY, '1');

  const ledger = createCrashLedger({ session, local });
  assert.equal(ledger.crashes(), 1);
  assert.equal(ledger.modelChoice()?.modelId, TINY_MODEL_ID);

  ledger.recordSuccess();
  assert.equal(ledger.crashes(), 0);
  assert.equal(local.getItem(CRASH_COUNT_KEY), '0');
  assert.equal(ledger.modelChoice()?.modelId, BASE_MODEL_ID);
});

test('storage errors are ignored safely', () => {
  const broken: StorageLike = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
    removeItem() {
      throw new Error('blocked');
    },
  };

  const ledger = createCrashLedger({ session: broken, local: broken });
  assert.equal(ledger.crashes(), 0);
  assert.equal(ledger.modelChoice()?.modelId, BASE_MODEL_ID);
  ledger.markBusy();
  ledger.clearBusy();
  ledger.recordSuccess();
});
