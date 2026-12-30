import assert from 'node:assert/strict';
import { test } from 'node:test';
import { micHelp } from './micHelp.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

test('each phone browser gets its own way back to the microphone', () => {
  const safari = micHelp(`${IPHONE} Version/18.1 Mobile/15E148 Safari/604.1`);
  assert.equal(safari.inApp, false);
  assert.match(safari.steps.join(' '), /Website Settings/);
  assert.match(micHelp(`${IPHONE} CriOS/131.0 Mobile/15E148 Safari/604.1`).steps[0], /Settings and find Chrome/);
  const chrome = micHelp(`${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36`);
  assert.equal(chrome.inApp, false);
  assert.match(chrome.steps[1], /Apps, Chrome, Permissions/);
  assert.match(micHelp(`${ANDROID} SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36`).steps[1], /Samsung Internet/);
});

test('pages inside other apps are recognised, and sent to the right browser', () => {
  assert.deepEqual([micHelp(`${IPHONE} Mobile/15E148 Instagram 360.0`)].map((h) => [h.inApp, h.openIn]), [[true, 'Safari']]);
  assert.equal(micHelp(`${IPHONE} Mobile/15E148`).inApp, true, 'no Safari/ means a page inside an app');
  const webview = micHelp('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36');
  assert.deepEqual([webview.inApp, webview.openIn], [true, 'Chrome']);
});

test('an iPad is not mistaken for a Mac', () => {
  assert.match(micHelp(MAC, 5).steps[0], /page button/);
  assert.match(micHelp(MAC, 0).steps[0], /^Click/);
});
