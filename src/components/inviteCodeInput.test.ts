import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTypedCode } from './inviteCodeInput.ts';

test('a typed invite code is accepted however it was written', () => {
  assert.equal(parseTypedCode('ABCDEFGHJK'), 'ABCDEFGHJK');
  assert.equal(parseTypedCode('abcde-fghjk'), 'ABCDEFGHJK');
  assert.equal(parseTypedCode('  ABCDE FGHJK '), 'ABCDEFGHJK');
});

test('anything that is not ten letters and numbers is rejected', () => {
  assert.equal(parseTypedCode(''), null);
  assert.equal(parseTypedCode('ABCDE'), null);
  assert.equal(parseTypedCode('ABCDEFGHJKMN'), null);
});

test('a pasted /join/:code invite URL is parsed cleanly', () => {
  assert.equal(parseTypedCode('https://curiousdates.com/join/ABCDEFGHJK'), 'ABCDEFGHJK');
  assert.equal(parseTypedCode('http://localhost:3000/join/abcde-fghjk/'), 'ABCDEFGHJK');
  assert.equal(
    parseTypedCode('  https://curiousdates.com/join/ABCDE-FGHJK?utm_source=sms&ref=friend#top  '),
    'ABCDEFGHJK',
  );
  assert.equal(parseTypedCode('curiousdates.com/join/ABCDEFGHJK'), 'ABCDEFGHJK');
  assert.equal(parseTypedCode('/join/abcde%20fghjk'), 'ABCDEFGHJK');

  const longUrl = `https://curiousdates.com/join/ABCDEFGHJK?${'utm_campaign=invite_share&'.repeat(7)}end=1`;
  assert.ok(longUrl.length >= 200);
  assert.equal(parseTypedCode(longUrl), 'ABCDEFGHJK');
});

test('malformed or wrong-length invite URLs are rejected', () => {
  assert.equal(parseTypedCode('https://curiousdates.com/join/'), null);
  assert.equal(parseTypedCode('https://curiousdates.com/join/SHORT'), null);
  assert.equal(parseTypedCode('https://curiousdates.com/join/ABCDEFGHJKMN'), null);
  assert.equal(parseTypedCode('https://curiousdates.com/join/ABCDEFGHJK/extra'), null);
  assert.equal(parseTypedCode('https://curiousdates.com/other/ABCDEFGHJK'), null);
});
