import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseThreads, isIOSDevice } from './threads.ts';

test('chooseThreads returns 1 when not cross-origin isolated', () => {
  assert.equal(chooseThreads({ isolated: false, hardwareConcurrency: 8, isIOS: false }), 1);
  assert.equal(chooseThreads({ isolated: false, hardwareConcurrency: 16, isIOS: false }), 1);
});

test('chooseThreads returns 1 on iOS even when isolated', () => {
  assert.equal(chooseThreads({ isolated: true, hardwareConcurrency: 6, isIOS: true }), 1);
});

test('chooseThreads scales from 1 to 4 based on half of hardwareConcurrency when isolated on non-iOS', () => {
  assert.equal(chooseThreads({ isolated: true, hardwareConcurrency: 1, isIOS: false }), 1);
  assert.equal(chooseThreads({ isolated: true, hardwareConcurrency: 2, isIOS: false }), 1);
  assert.equal(chooseThreads({ isolated: true, hardwareConcurrency: 4, isIOS: false }), 2);
  assert.equal(chooseThreads({ isolated: true, hardwareConcurrency: 6, isIOS: false }), 3);
  assert.equal(chooseThreads({ isolated: true, hardwareConcurrency: 8, isIOS: false }), 4);
  assert.equal(chooseThreads({ isolated: true, hardwareConcurrency: 16, isIOS: false }), 4);
  assert.equal(chooseThreads({ isolated: true, hardwareConcurrency: Number.NaN, isIOS: false }), 1);
});

test('isIOSDevice detects iPhone, iPad, iPod, and iPadOS desktop-mode Macintosh with touch', () => {
  assert.equal(isIOSDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5), true);
  assert.equal(isIOSDevice('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', 5), true);
  assert.equal(isIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), true);
  assert.equal(isIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), false);
  assert.equal(isIOSDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10), false);
});
