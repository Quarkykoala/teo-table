import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BASE_MODEL_APPROX_MB,
  BASE_MODEL_ID,
  BUSY_MARKER_KEY,
  chooseModelForCrashes,
  CRASH_COUNT_KEY,
  CRASH_TIMESTAMP_KEY,
  CRASH_TTL_MS,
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

test('recordSuccess resets crash count to 0 and clears storage keys', () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  let now = 1_700_000_000_000;
  session.setItem(BUSY_MARKER_KEY, '1');

  const ledger = createCrashLedger({ session, local }, () => now);
  assert.equal(ledger.crashes(), 1);
  assert.equal(local.getItem(CRASH_TIMESTAMP_KEY), String(now));
  assert.equal(ledger.modelChoice()?.modelId, TINY_MODEL_ID);

  ledger.markBusy();
  ledger.recordSuccess();
  assert.equal(ledger.crashes(), 0);
  assert.equal(local.getItem(CRASH_COUNT_KEY), null);
  assert.equal(local.getItem(CRASH_TIMESTAMP_KEY), null);
  assert.equal(session.getItem(BUSY_MARKER_KEY), null);
  assert.equal(ledger.modelChoice()?.modelId, BASE_MODEL_ID);
});

test('crash count expires after 24 hours and stays active before 24 hours', () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  let now = 1_700_000_000_000;

  session.setItem(BUSY_MARKER_KEY, '1');
  createCrashLedger({ session, local }, () => now);
  session.setItem(BUSY_MARKER_KEY, '1');
  const locked = createCrashLedger({ session, local }, () => now);
  assert.equal(locked.crashes(), 2);
  assert.equal(locked.modelChoice(), null);

  // Just before 24 hours: still locked out.
  now += CRASH_TTL_MS - 1;
  const stillLocked = createCrashLedger({ session, local }, () => now);
  assert.equal(stillLocked.crashes(), 2);
  assert.equal(stillLocked.modelChoice(), null);

  // At 24 hours: expires automatically (both on open ledger and new ledger).
  now += 1;
  assert.equal(stillLocked.crashes(), 0);
  assert.equal(stillLocked.modelChoice()?.modelId, BASE_MODEL_ID);
  assert.equal(local.getItem(CRASH_COUNT_KEY), null);
  assert.equal(local.getItem(CRASH_TIMESTAMP_KEY), null);

  const fresh = createCrashLedger({ session, local }, () => now);
  assert.equal(fresh.crashes(), 0);
  assert.equal(fresh.modelChoice()?.modelId, BASE_MODEL_ID);
});

test('legacy crash lockout without timestamp is treated as expired', () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  local.setItem(CRASH_COUNT_KEY, '2');

  const ledger = createCrashLedger({ session, local }, () => 1_700_000_000_000);
  assert.equal(ledger.crashes(), 0);
  assert.equal(ledger.modelChoice()?.modelId, BASE_MODEL_ID);
  assert.equal(local.getItem(CRASH_COUNT_KEY), null);
  assert.equal(local.getItem(CRASH_TIMESTAMP_KEY), null);
});

test('resetCrashes clears lockout state and all storage keys', () => {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  const now = 1_700_000_000_000;
  local.setItem(CRASH_COUNT_KEY, '2');
  local.setItem(CRASH_TIMESTAMP_KEY, String(now));

  const ledger = createCrashLedger({ session, local }, () => now);
  assert.equal(ledger.crashes(), 2);
  assert.equal(ledger.modelChoice(), null);

  ledger.markBusy();
  ledger.resetCrashes();
  assert.equal(ledger.crashes(), 0);
  assert.equal(ledger.modelChoice()?.modelId, BASE_MODEL_ID);
  assert.equal(local.getItem(CRASH_COUNT_KEY), null);
  assert.equal(local.getItem(CRASH_TIMESTAMP_KEY), null);
  assert.equal(session.getItem(BUSY_MARKER_KEY), null);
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
  ledger.resetCrashes();
});
