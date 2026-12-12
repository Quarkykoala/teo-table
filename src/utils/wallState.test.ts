import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { WallAnswer, WallPrompt } from '../types.ts';
import { applyPostedAnswer, hasNewerActivity, parseWallSortParam } from './wallState.ts';

function makePrompt(id: number, createdAt: string, lastActivityAt = createdAt): WallPrompt {
  return {
    id,
    author: 'TwoTable',
    anonymous: false,
    text: `Prompt ${id}`,
    createdAt,
    lastActivityAt,
    composeMs: 0,
    keystrokes: 10,
    spokenMs: 0,
    inputMethod: 'typed',
    answerCount: 0,
    answers: [],
  };
}

function makeAnswer(id: number, createdAt: string): WallAnswer {
  return {
    id,
    author: 'camus',
    anonymous: false,
    text: `Answer ${id}`,
    createdAt,
    composeMs: 2000,
    keystrokes: 10,
    spokenMs: 0,
    inputMethod: 'typed',
  };
}

describe('wallState helpers', () => {
  test('parseWallSortParam normalizes query parameter values', () => {
    assert.equal(parseWallSortParam(null), 'activity');
    assert.equal(parseWallSortParam(undefined), 'activity');
    assert.equal(parseWallSortParam('activity'), 'activity');
    assert.equal(parseWallSortParam('newest'), 'newest');
    assert.equal(parseWallSortParam('unknown'), 'activity');
  });

  test('hasNewerActivity returns true only when lastActivityAt is strictly newer than createdAt', () => {
    const t1 = '2026-12-01T10:00:00.000Z';
    const t2 = '2026-12-09T20:19:44.479Z';
    assert.equal(hasNewerActivity({ createdAt: t1, lastActivityAt: t1 }), false);
    assert.equal(hasNewerActivity({ createdAt: t1, lastActivityAt: undefined }), false);
    assert.equal(hasNewerActivity({ createdAt: t2, lastActivityAt: t1 }), false);
    assert.equal(hasNewerActivity({ createdAt: t1, lastActivityAt: t2 }), true);
  });

  test('applyPostedAnswer updates lastActivityAt and moves prompt to top in activity mode only', () => {
    const prompts = [
      makePrompt(12, '2026-12-05T12:00:00.000Z'),
      makePrompt(6, '2026-12-03T12:00:00.000Z'),
      makePrompt(1, '2026-12-01T12:00:00.000Z'),
    ];
    const answer = makeAnswer(99, '2026-12-09T20:19:44.479Z');

    const inActivity = applyPostedAnswer(prompts, 6, answer, 'activity');
    assert.deepEqual(
      inActivity.map((p) => p.id),
      [6, 12, 1],
    );
    assert.equal(inActivity[0].lastActivityAt, answer.createdAt);
    assert.equal(inActivity[0].answerCount, 1);
    assert.equal(inActivity[0].answers.length, 1);

    const inNewest = applyPostedAnswer(prompts, 6, answer, 'newest');
    assert.deepEqual(
      inNewest.map((p) => p.id),
      [12, 6, 1],
    );
    assert.equal(inNewest[1].lastActivityAt, answer.createdAt);
    assert.equal(inNewest[1].answerCount, 1);
  });
});
