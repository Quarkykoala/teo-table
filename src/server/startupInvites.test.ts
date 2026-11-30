import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ensureStartupInvites, lookupInvite, parseInviteCount } from './accounts.ts';
import { createDatabase } from './db.ts';
import { ensureUser } from './users.ts';

function inviteCount(db: ReturnType<typeof createDatabase>): number {
  return Number((db.prepare('SELECT COUNT(*) AS count FROM invites').get() as { count: number }).count);
}

test('an empty wall gets the requested number of working root invites', () => {
  const db = createDatabase(':memory:');
  const codes = ensureStartupInvites(db, 3, Date.now());
  assert.equal(codes.length, 3);
  assert.equal(new Set(codes).size, 3);
  for (const code of codes) {
    assert.deepEqual(lookupInvite(db, code), { valid: true, inviterName: null });
  }
});

test('restarting on the same database shows the same unused invites instead of minting more', () => {
  const db = createDatabase(':memory:');
  const first = ensureStartupInvites(db, 2, Date.now());
  const second = ensureStartupInvites(db, 2, Date.now());
  assert.deepEqual(second, first);
  assert.equal(inviteCount(db), 2);
});

test('once anyone has joined, startup creates and shows nothing', () => {
  const db = createDatabase(':memory:');
  const [code] = ensureStartupInvites(db, 2, Date.now());
  ensureUser(db, 'member-1', Date.now());
  db.prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ?').run('member-1', Date.now(), code);
  assert.deepEqual(ensureStartupInvites(db, 2, Date.now()), []);
  assert.equal(inviteCount(db), 2);
});

test('a count of zero does nothing', () => {
  const db = createDatabase(':memory:');
  assert.deepEqual(ensureStartupInvites(db, 0, Date.now()), []);
  assert.equal(inviteCount(db), 0);
});

test('INITIAL_INVITES is read as a whole number from 0 to 100', () => {
  assert.equal(parseInviteCount(undefined), 0);
  assert.equal(parseInviteCount(''), 0);
  assert.equal(parseInviteCount('abc'), 0);
  assert.equal(parseInviteCount('-4'), 0);
  assert.equal(parseInviteCount('5'), 5);
  assert.equal(parseInviteCount(' 7 '), 7);
  assert.equal(parseInviteCount('2.9'), 2);
  assert.equal(parseInviteCount('5000'), 100);
});
