import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WallPrompt } from '../types.ts';
import { mergeNextBefore, mergeWallPrompts } from './wallMerge.ts';

function makePrompt(id: number, overrides: Partial<WallPrompt> = {}): WallPrompt {
  return {
    id,
    author: 'Alice',
    anonymous: false,
    text: `Prompt ${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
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

test('mergeNextBefore preserves pagination cursor when older prompts are loaded', () => {
  const existing = [makePrompt(5), makePrompt(4), makePrompt(3), makePrompt(2), makePrompt(1)];
  const incomingPage = { prompts: [makePrompt(5), makePrompt(4)], nextBefore: 4 };

  // User already loaded down to id 1 (no more pages -> previousNextBefore is null).
  assert.equal(mergeNextBefore(existing, incomingPage, null), null);

  // User loaded page 2 and there is still a page 3 (previousNextBefore is 1).
  assert.equal(mergeNextBefore(existing, incomingPage, 1), 1);
});

test('mergeNextBefore uses incoming cursor when existing wall is empty', () => {
  const incomingPage = { prompts: [makePrompt(20), makePrompt(19)], nextBefore: 19 };
  assert.equal(mergeNextBefore([], incomingPage, null), 19);
});
