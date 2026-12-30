/** Multi-use group invite codes: seats, expiry, revocation, traceability and moderation. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import {
  banGroupMembers,
  banUser,
  createGroupInvite,
  createMemberInvite,
  createRootInvites,
  inviteBranch,
  listGroupInvites,
  lookupInvite,
  normalizeInviteCode,
  registerAccount,
  revokeGroupInvite,
  unbanUser,
} from './accounts.ts';
import { createApp } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, fakeResponse, joinWithInvite } from './fakePasskeys.ts';

type Db = ReturnType<typeof createDatabase>;

const NOW = 1_700_000_000_000;
const HOUR_MS = 60 * 60_000;

let sequence = 0;

function credentials(): { id: string; publicKey: Uint8Array; counter: number; transports: string[] } {
  sequence += 1;
  return {
    id: `group-credential-${sequence}`,
    publicKey: new Uint8Array([1, 2, 3]),
    counter: 0,
    transports: ['internal'],
  };
}

function register(db: Db, inviteCode: string, userId: string, displayName: string, now = NOW): boolean {
  return registerAccount(
    db,
    {
      userId,
      displayName,
      inviteCode,
      credential: credentials(),
      label: 'Test',
    },
    now,
  );
}

function addUser(db: Db, id: string, displayName: string, now = NOW): void {
  db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run(id, displayName, now);
}

function userRow(db: Db, id: string): { invitedBy: string | null; inviteGroup: string | null; bannedAt: number | null } {
  const row = db
    .prepare('SELECT invited_by AS invitedBy, invite_group AS inviteGroup, banned_at AS bannedAt FROM users WHERE id = ?')
    .get(id) as { invitedBy: string | null; inviteGroup: string | null; bannedAt: number | null };
  return { invitedBy: row.invitedBy, inviteGroup: row.inviteGroup, bannedAt: row.bannedAt };
}

async function withServer(run: (ctx: { baseUrl: string; db: Db }) => Promise<void>): Promise<void> {
  const db = createDatabase(':memory:');
  const server: Server = createApp({ db, passkeys: fakePasskeys(), authRateLimit: { max: 10_000 } }).listen(
    0,
    '127.0.0.1',
  );
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run({ baseUrl: `http://127.0.0.1:${port}`, db });
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    db.close();
  }
}

test('a group invite has a normal invite code format and looks valid with its label', () => {
  const db = createDatabase(':memory:');
  const code = createGroupInvite(db, { label: 'Class 9B', maxUses: 3, expiresAt: NOW + HOUR_MS }, NOW);
  assert.equal(normalizeInviteCode(code), code);
  assert.deepEqual(lookupInvite(db, code, NOW), { valid: true, inviterName: null, group: 'Class 9B' });
  assert.deepEqual(listGroupInvites(db), [
    {
      code,
      label: 'Class 9B',
      inviterId: null,
      maxUses: 3,
      uses: 0,
      createdAt: NOW,
      expiresAt: NOW + HOUR_MS,
      revokedAt: null,
    },
  ]);
});

test('a group invite stops working at its use cap and later registrations are refused', () => {
  const db = createDatabase(':memory:');
  const code = createGroupInvite(db, { label: 'Team', maxUses: 2, expiresAt: null }, NOW);
  assert.equal(register(db, code, 'seat-1', 'First'), true);
  assert.equal(register(db, code, 'seat-2', 'Second'), true);
  assert.deepEqual(lookupInvite(db, code, NOW), { valid: false, inviterName: null });
  assert.equal(register(db, code, 'seat-3', 'Third'), false);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 2);
  assert.equal(listGroupInvites(db)[0].uses, 2);
  assert.deepEqual(userRow(db, 'seat-1'), { invitedBy: null, inviteGroup: code, bannedAt: null });
});

test('an expired group invite is invalid and cannot be registered', () => {
  const db = createDatabase(':memory:');
  const code = createGroupInvite(db, { label: 'Brief', maxUses: 5, expiresAt: NOW + 1_000 }, NOW);
  assert.equal(lookupInvite(db, code, NOW + 999).valid, true);
  assert.deepEqual(lookupInvite(db, code, NOW + 1_000), { valid: false, inviterName: null });
  assert.equal(register(db, code, 'too-late', 'Late', NOW + 1_000), false);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 0);
});

test('revoking a group invite stops lookups and new registrations', () => {
  const db = createDatabase(':memory:');
  const code = createGroupInvite(db, { label: 'Mistake', maxUses: 5, expiresAt: null }, NOW);
  assert.equal(revokeGroupInvite(db, code, NOW + 10), true);
  assert.deepEqual(lookupInvite(db, code, NOW + 10), { valid: false, inviterName: null });
  assert.equal(register(db, code, 'revoked-joiner', 'Late', NOW + 10), false);
  assert.equal(revokeGroupInvite(db, code, NOW + 20), false);
  assert.equal(listGroupInvites(db)[0].revokedAt, NOW + 10);
});

test('the existing register flow joins a whole group and only one wins the last seat', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const code = createGroupInvite(db, { label: 'Discord', maxUses: 1, expiresAt: null }, Date.now());
    const lookupResponse = await fetch(`${baseUrl}/api/invites/${code}`);
    assert.deepEqual(await lookupResponse.json(), { valid: true, inviterName: null, group: 'Discord' });

    const start = async (displayName: string): Promise<{ ceremonyId: string; options: unknown }> => {
      const response = await fetch(`${baseUrl}/api/auth/register/options`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inviteCode: code, displayName, adult: true, acceptTerms: true }),
      });
      assert.equal(response.status, 200);
      return (await response.json()) as { ceremonyId: string; options: unknown };
    };
    const verify = async (started: { ceremonyId: string; options: unknown }, credentialId: string): Promise<number> => {
      const response = await fetch(`${baseUrl}/api/auth/register/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ceremonyId: started.ceremonyId,
          response: fakeResponse(credentialId, started.options),
        }),
      });
      return response.status;
    };

    const first = await start('First');
    const second = await start('Second');
    assert.equal(await verify(first, 'race-winner'), 201);
    assert.equal(await verify(second, 'race-loser'), 409);

    const openCode = createGroupInvite(db, { label: 'Class', maxUses: 2, expiresAt: null }, Date.now());
    await joinWithInvite(baseUrl, openCode, 'Classmate One');
    await joinWithInvite(baseUrl, openCode, 'Classmate Two');
    const joined = db
      .prepare('SELECT COUNT(*) AS n FROM users WHERE invite_group = ?')
      .get(openCode) as { n: number };
    assert.equal(Number(joined.n), 2);
    assert.deepEqual(await (await fetch(`${baseUrl}/api/invites/${openCode}`)).json(), {
      valid: false,
      inviterName: null,
    });
  });
});

test('a joiner is recorded with invited_by and invite_group', () => {
  const db = createDatabase(':memory:');
  addUser(db, 'inviter-1', 'Ada', NOW - 5_000);
  const code = createGroupInvite(
    db,
    { label: 'Discord server', maxUses: 5, expiresAt: null, inviterId: 'inviter-1' },
    NOW,
  );
  assert.equal(register(db, code, 'joiner-1', 'Grace'), true);
  assert.deepEqual(userRow(db, 'joiner-1'), { invitedBy: 'inviter-1', inviteGroup: code, bannedAt: null });
  assert.deepEqual(lookupInvite(db, code, NOW), {
    valid: true,
    inviterName: 'Ada',
    group: 'Discord server',
  });
});

test('single-use invites behave exactly as before around group invites', () => {
  const db = createDatabase(':memory:');
  const [code] = createRootInvites(db, 1, NOW);
  assert.deepEqual(lookupInvite(db, code, NOW), { valid: true, inviterName: null });
  assert.equal(register(db, code, 'single-1', 'Single'), true);
  assert.deepEqual(lookupInvite(db, code, NOW), { valid: false, inviterName: null });
  assert.equal(register(db, code, 'single-2', 'Second'), false);
  const user = userRow(db, 'single-1');
  assert.equal(user.invitedBy, null);
  assert.equal(user.inviteGroup, null);
  const invite = db
    .prepare('SELECT used_by AS usedBy, used_at AS usedAt FROM invites WHERE code = ?')
    .get(code) as { usedBy: string | null; usedAt: number | null };
  assert.equal(invite.usedBy, 'single-1');
  assert.equal(invite.usedAt, NOW);
  assert.equal(listGroupInvites(db).length, 0);
});

test('ban-group bans only the joiners of that group code', () => {
  const db = createDatabase(':memory:');
  const codeA = createGroupInvite(db, { label: 'Group A', maxUses: 5, expiresAt: null }, NOW);
  const codeB = createGroupInvite(db, { label: 'Group B', maxUses: 5, expiresAt: null }, NOW);
  assert.equal(register(db, codeA, 'a-1', 'A One'), true);
  assert.equal(register(db, codeA, 'a-2', 'A Two'), true);
  assert.equal(register(db, codeB, 'b-1', 'B One'), true);
  const [rootCode] = createRootInvites(db, 1, NOW);
  assert.equal(register(db, rootCode, 'solo', 'Solo'), true);

  assert.equal(banGroupMembers(db, codeA, NOW + 100), 2);
  assert.equal(banGroupMembers(db, codeA, NOW + 200), 0);
  for (const id of ['a-1', 'a-2']) {
    assert.ok(userRow(db, id).bannedAt, `${id} should be banned`);
  }
  for (const id of ['b-1', 'solo']) {
    assert.equal(userRow(db, id).bannedAt, null, `${id} should stay active`);
  }
  assert.equal(lookupInvite(db, codeB, NOW + 100).valid, true);
});

test('a group invite made by someone who was banned is invalid and cannot be used', () => {
  const db = createDatabase(':memory:');
  addUser(db, 'banned-inviter', 'Mallory', NOW);
  const code = createGroupInvite(
    db,
    { label: 'Mallory group', maxUses: 5, expiresAt: null, inviterId: 'banned-inviter' },
    NOW,
  );
  assert.equal(lookupInvite(db, code, NOW).valid, true);
  assert.equal(banUser(db, 'banned-inviter', NOW + 1), true);
  assert.deepEqual(lookupInvite(db, code, NOW + 10), { valid: false, inviterName: null });
  assert.equal(register(db, code, 'banned-group-joiner', 'Victim', NOW + 10), false);
  assert.equal(unbanUser(db, 'banned-inviter'), true);
  assert.equal(lookupInvite(db, code, NOW + 20).valid, true);
});

test('the invite branch of a member includes everyone who joined through their group code', () => {
  const db = createDatabase(':memory:');
  addUser(db, 'member-root', 'Ada', NOW);
  const groupCode = createGroupInvite(
    db,
    { label: 'Ada class', maxUses: 5, expiresAt: null, inviterId: 'member-root' },
    NOW,
  );
  assert.equal(register(db, groupCode, 'group-joiner', 'Grace', NOW), true);
  const nextCode = createMemberInvite(db, 'group-joiner', NOW);
  assert.ok(nextCode);
  assert.equal(register(db, nextCode, 'grandchild', 'Grandchild', NOW), true);

  const branch = inviteBranch(db, 'member-root');
  assert.deepEqual(new Set(branch), new Set(['group-joiner', 'grandchild']));

  for (const id of ['member-root', ...branch]) {
    assert.equal(banUser(db, id, NOW + 10), true);
  }
  assert.ok(userRow(db, 'group-joiner').bannedAt);
  assert.ok(userRow(db, 'grandchild').bannedAt);
});
