import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WallPrompt } from '../types.ts';
import { mergeNextBefore, mergeNextCursor, mergeWallPrompts } from './wallMerge.ts';

function makePrompt(id: number, overrides: Partial<WallPrompt> = {}): WallPrompt {
  return {
    id,
    author: 'Alice',
    anonymous: false,
    text: `Prompt ${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastActivityAt: '2026-01-01T00:00:00.000Z',
    composeMs: 1000,
    keystrokes: 10,
    spokenMs: 0,
    inputMethod: 'typed',
    answerCount: 0,
    answers: [],
    ...overrides,
  };
}

test('mergeWallPrompts preserves older paginated prompts and updates top window', () => {
  const existing = [
    makePrompt(5, { author: 'Someone' }),
    makePrompt(4),
    makePrompt(3),
    makePrompt(2),
    makePrompt(1),
  ];
  const incoming = [
    makePrompt(6, { author: 'Bob' }),
    makePrompt(5, { author: 'Alice (updated)' }),
    makePrompt(4),
  ];

  const merged = mergeWallPrompts(existing, incoming);
  assert.deepEqual(
    merged.map((p) => p.id),
    [6, 5, 4, 3, 2, 1],
  );
  assert.equal(merged[1].author, 'Alice (updated)');
});

test('mergeWallPrompts removes prompts hidden within the top window while keeping older pages', () => {
  const existing = [makePrompt(5), makePrompt(4), makePrompt(3), makePrompt(2), makePrompt(1)];
  // Prompt 4 was hidden, so the top 3 returned by the server are now [5, 3, 2].
  const incoming = [makePrompt(5), makePrompt(3), makePrompt(2)];

  const merged = mergeWallPrompts(existing, incoming);
  assert.deepEqual(
    merged.map((p) => p.id),
    [5, 3, 2, 1],
  );
});

test('mergeWallPrompts preserves older paginated prompts under activity sort', () => {
  const existing = [
    makePrompt(10, { lastActivityAt: '2026-01-05T00:00:00.000Z' }),
    makePrompt(2, { lastActivityAt: '2026-01-04T00:00:00.000Z' }),
    makePrompt(8, { lastActivityAt: '2026-01-03T00:00:00.000Z' }),
    makePrompt(9, { lastActivityAt: '2026-01-02T00:00:00.000Z' }),
  ];
  const incoming = [
    makePrompt(11, { lastActivityAt: '2026-01-06T00:00:00.000Z' }),
    makePrompt(10, { lastActivityAt: '2026-01-05T00:00:00.000Z', author: 'Updated' }),
  ];

  const merged = mergeWallPrompts(existing, incoming, 'activity');
  assert.deepEqual(
    merged.map((p) => p.id),
    [11, 10, 2, 8, 9],
  );
  assert.equal(merged[1].author, 'Updated');
});

test('mergeNextBefore preserves pagination cursor when older prompts are loaded', () => {
  const existing = [makePrompt(5), makePrompt(4), makePrompt(3), makePrompt(2), makePrompt(1)];
  const incomingPage = { prompts: [makePrompt(5), makePrompt(4)], nextBefore: 4, nextCursor: 'c4' };

  // User already loaded down to id 1 (no more pages -> previousNextBefore is null).
  assert.equal(mergeNextBefore(existing, incomingPage, null), null);

  // User loaded page 2 and there is still a page 3 (previousNextBefore is 1).
  assert.equal(mergeNextBefore(existing, incomingPage, 1), 1);
});

test('mergeNextBefore uses incoming cursor when existing wall is empty', () => {
  const incomingPage = { prompts: [makePrompt(20), makePrompt(19)], nextBefore: 19, nextCursor: 'c19' };
  assert.equal(mergeNextBefore([], incomingPage, null), 19);
});

test('mergeNextCursor preserves opaque cursor when older activity pages are loaded', () => {
  const existing = [
    makePrompt(10, { lastActivityAt: '2026-01-05T00:00:00.000Z' }),
    makePrompt(2, { lastActivityAt: '2026-01-04T00:00:00.000Z' }),
    makePrompt(8, { lastActivityAt: '2026-01-03T00:00:00.000Z' }),
  ];
  const incomingPage = {
    prompts: [makePrompt(10, { lastActivityAt: '2026-01-05T00:00:00.000Z' })],
    nextBefore: null,
    nextCursor: 'cursor-page-2',
  };

  assert.equal(mergeNextCursor(existing, incomingPage, 'cursor-page-3', 'activity'), 'cursor-page-3');
  assert.equal(mergeNextCursor(existing, incomingPage, null, 'activity'), null);
  assert.equal(mergeNextCursor([], incomingPage, null, 'activity'), 'cursor-page-2');
});
