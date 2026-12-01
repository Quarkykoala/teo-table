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
