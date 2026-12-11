import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearTrialDraft,
  getOrCreateDeviceId,
  getSavedDraftPromptId,
  loadTrialDraft,
  saveTrialDraft,
  type StorageLike,
} from './trialDraftStorage.ts';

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

test('saves, loads, and clears a trial draft with its compose telemetry', () => {
  const storage = memoryStorage();
  assert.equal(loadTrialDraft(42, storage), null);
  assert.equal(getSavedDraftPromptId(storage), null);

  saveTrialDraft(
    {
      promptId: 42,
      text: 'Someone paid for my coffee when my card declined.',
      displayName: 'Sam',
      anonymous: true,
      email: 'sam@example.com',
      stats: { composeMs: 6_200, keystrokes: 48, spokenMs: 0, spokenChars: 0 },
    },
    storage,
  );

  assert.equal(getSavedDraftPromptId(storage), 42);
  assert.equal(loadTrialDraft(99, storage), null);

  const restored = loadTrialDraft(42, storage);
  assert.ok(restored);
  assert.equal(restored.text, 'Someone paid for my coffee when my card declined.');
  assert.equal(restored.displayName, 'Sam');
  assert.equal(restored.anonymous, true);
  assert.equal(restored.email, 'sam@example.com');
  assert.deepEqual(restored.stats, {
    composeMs: 6_200,
    keystrokes: 48,
    spokenMs: 0,
    spokenChars: 0,
  });

  // Clearing a different promptId leaves prompt 42 intact
  clearTrialDraft(99, storage);
  assert.ok(loadTrialDraft(42, storage));

  clearTrialDraft(42, storage);
  assert.equal(loadTrialDraft(42, storage), null);
  assert.equal(getSavedDraftPromptId(storage), null);
});

test('getOrCreateDeviceId persists a stable device id', () => {
  const storage = memoryStorage();
  const first = getOrCreateDeviceId(storage);
  const second = getOrCreateDeviceId(storage);
  assert.ok(first && first.length >= 8);
  assert.equal(first, second);
});
