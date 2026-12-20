import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPasskeyCancelled, passkeysSupported } from './passkeySupport.ts';

function withPublicKeyCredential(value: unknown, run: () => void): void {
  const globalRecord = globalThis as Record<string, unknown>;
  const hadKey = 'PublicKeyCredential' in globalRecord;
  const original = globalRecord.PublicKeyCredential;
  if (value === undefined) {
    delete globalRecord.PublicKeyCredential;
  } else {
    globalRecord.PublicKeyCredential = value;
  }
  try {
    run();
  } finally {
    if (!hadKey) {
      delete globalRecord.PublicKeyCredential;
    } else {
      globalRecord.PublicKeyCredential = original;
    }
  }
}

test('passkeysSupported returns true only when globalThis.PublicKeyCredential is a function', () => {
  withPublicKeyCredential(undefined, () => {
    assert.equal(passkeysSupported(), false);
  });
  withPublicKeyCredential({}, () => {
    assert.equal(passkeysSupported(), false);
  });
  withPublicKeyCredential(function PublicKeyCredential() {}, () => {
    assert.equal(passkeysSupported(), true);
  });
});

test('isPasskeyCancelled matches Error instances named PasskeyCancelled', () => {
  const cancelled = new Error('Cancelled.');
  cancelled.name = 'PasskeyCancelled';
  assert.equal(isPasskeyCancelled(cancelled), true);
  assert.equal(isPasskeyCancelled(new Error('Other')), false);
  assert.equal(isPasskeyCancelled({ name: 'PasskeyCancelled' }), false);
  assert.equal(isPasskeyCancelled(null), false);
});
