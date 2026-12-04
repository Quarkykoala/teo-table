import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLocalSpeechEligible } from './localSpeech.ts';

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36';

test('isLocalSpeechEligible allows desktop browser when availability is available and not overridden', () => {
  assert.equal(
    isLocalSpeechEligible({
      ua: DESKTOP_CHROME_UA,
      maxTouchPoints: 0,
      engineOverride: null,
      availability: 'available',
    }),
    true,
  );
});

test('isLocalSpeechEligible rejects mobile and iOS devices', () => {
  assert.equal(
    isLocalSpeechEligible({
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
      maxTouchPoints: 5,
      engineOverride: null,
      availability: 'available',
    }),
    false,
  );
  assert.equal(
    isLocalSpeechEligible({
      ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      maxTouchPoints: 5,
      engineOverride: null,
      availability: 'available',
    }),
    false,
  );
  assert.equal(
    isLocalSpeechEligible({
      ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari/537.36',
      maxTouchPoints: 5,
      engineOverride: null,
      availability: 'available',
    }),
    false,
  );
});

test('isLocalSpeechEligible rejects when engineOverride is model', () => {
  assert.equal(
    isLocalSpeechEligible({
      ua: DESKTOP_CHROME_UA,
      maxTouchPoints: 0,
      engineOverride: 'model',
      availability: 'available',
    }),
    false,
  );
});

test('isLocalSpeechEligible requires availability to be exactly available', () => {
  for (const availability of ['downloadable', 'downloading', 'unavailable', '', null]) {
    assert.equal(
      isLocalSpeechEligible({
        ua: DESKTOP_CHROME_UA,
        maxTouchPoints: 0,
        engineOverride: null,
        availability,
      }),
      false,
      `expected false for availability=${String(availability)}`,
    );
  }
});
