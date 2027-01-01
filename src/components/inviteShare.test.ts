import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INTRO } from '../intro.ts';
import {
  displayInviteCode,
  inviteLink,
  invitePreviewTitle,
  inviteShareMessage,
  shareOrCopyInvite,
} from './inviteShare.ts';

test('inviteLink and displayInviteCode format codes cleanly', () => {
  assert.equal(inviteLink('ABCDEFGHJK', 'https://curiousdates.com/'), 'https://curiousdates.com/join/ABCDEFGHJK');
  assert.equal(displayInviteCode('ABCDEFGHJK'), 'ABCDE-FGHJK');
  assert.equal(displayInviteCode('SHORT'), 'SHORT');
});

test('invitePreviewTitle and inviteShareMessage include inviter name when present and fall back cleanly', () => {
  assert.equal(invitePreviewTitle('Alex'), 'Alex invited you to TwoTable');
  assert.equal(invitePreviewTitle('  '), "You're invited to TwoTable");
  assert.equal(invitePreviewTitle(null), "You're invited to TwoTable");

  const message = inviteShareMessage('ABCDEFGHJK', 'Alex', 'https://curiousdates.com');
  assert.match(message, /Alex invited you to TwoTable/);
  assert.match(message, /three questions.*Identity Map.*nightly drop/);
  assert.match(message, /https:\/\/curiousdates\.com\/join\/ABCDEFGHJK$/);
});

test('shareOrCopyInvite invokes navigator.share when supported', async () => {
  let shared: ShareData | null = null;
  let copied: string | null = null;

  const outcome = await shareOrCopyInvite({
    code: 'ABCDEFGHJK',
    inviterName: 'Alex',
    origin: 'https://curiousdates.com',
    share: async (data) => {
      shared = data;
    },
    writeClipboard: async (text) => {
      copied = text;
    },
  });

  assert.equal(outcome, 'shared');
  assert.deepEqual(shared, {
    title: 'Alex invited you to TwoTable',
    text: `Alex invited you to TwoTable. ${INTRO}`,
    url: 'https://curiousdates.com/join/ABCDEFGHJK',
  });
  assert.equal(copied, null);
});

test('shareOrCopyInvite ignores user cancellation (AbortError) without writing to clipboard', async () => {
  let copied: string | null = null;
  const abortError = Object.assign(new Error('Share canceled'), { name: 'AbortError' });

  const outcome = await shareOrCopyInvite({
    code: 'ABCDEFGHJK',
    inviterName: 'Alex',
    origin: 'https://curiousdates.com',
    share: async () => {
      throw abortError;
    },
    writeClipboard: async (text) => {
      copied = text;
    },
  });

  assert.equal(outcome, 'cancelled');
  assert.equal(copied, null);
});

test('shareOrCopyInvite falls back to copying TwoTable message and link when share is unsupported', async () => {
  let copied: string | null = null;

  const outcome = await shareOrCopyInvite({
    code: 'ABCDEFGHJK',
    inviterName: 'Alex',
    origin: 'https://curiousdates.com',
    writeClipboard: async (text) => {
      copied = text;
    },
  });

  assert.equal(outcome, 'copied');
  assert.equal(
    copied,
    `Alex invited you to TwoTable. ${INTRO}\nhttps://curiousdates.com/join/ABCDEFGHJK`,
  );
});
