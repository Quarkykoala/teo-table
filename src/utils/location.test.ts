/** Unit tests for safeDecodeURIComponent and parseLocation. */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseLocation, safeDecodeURIComponent } from './location.ts';

describe('safeDecodeURIComponent', () => {
  test('decodes valid ASCII and percent-encoded UTF-8 strings', () => {
    assert.equal(safeDecodeURIComponent('ABCD-1234'), 'ABCD-1234');
    assert.equal(safeDecodeURIComponent('hello%20world'), 'hello world');
    assert.equal(safeDecodeURIComponent('%E2%9C%93'), '✓');
  });

  test('returns null instead of throwing on malformed percent-encoding', () => {
    assert.equal(safeDecodeURIComponent('%E0%A4%A'), null);
    assert.equal(safeDecodeURIComponent('%ZZ'), null);
    assert.equal(safeDecodeURIComponent('%'), null);
    assert.equal(safeDecodeURIComponent('abc%2'), null);
  });
});

describe('parseLocation', () => {
  test('parses the Identity Map and overlap links', () => {
    assert.deepEqual(parseLocation('/map', ''), { route: 'map', inviteCode: null });
    assert.deepEqual(parseLocation('/overlap/aB_9-x', ''), { route: 'overlap', inviteCode: null, mapToken: 'aB_9-x' });
    assert.equal(parseLocation('/overlap/<script>', '').route, 'wall');
  });

  test('parses valid /join/CODE routes', () => {
    assert.deepEqual(parseLocation('/join/ABCD-1234', ''), {
      route: 'join',
      inviteCode: 'ABCD-1234',
    });
    assert.deepEqual(parseLocation('/join/ABCD%2D1234/', ''), {
      route: 'join',
      inviteCode: 'ABCD-1234',
    });
  });

  test('returns a safe invalid-invite state for malformed /join/* paths', () => {
    assert.deepEqual(parseLocation('/join/%E0%A4%A', ''), {
      route: 'join',
      inviteCode: null,
    });
  });

  test('preserves hash routes for wall and /#/me', () => {
    assert.deepEqual(parseLocation('/', '#/'), { route: 'wall', inviteCode: null });
    assert.deepEqual(parseLocation('/', '#/me'), { route: 'me', inviteCode: null });
    assert.deepEqual(parseLocation('/', '#/me/'), { route: 'me', inviteCode: null });
  });

  test('parses /prompts/:id routes and optional #answer-:answerId hashes', () => {
    assert.deepEqual(parseLocation('/prompts/42', ''), {
      route: 'prompt',
      inviteCode: null,
      promptId: 42,
      answerId: null,
    });
    assert.deepEqual(parseLocation('/prompts/42/', '#answer-7'), {
      route: 'prompt',
      inviteCode: null,
      promptId: 42,
      answerId: 7,
    });
    assert.deepEqual(parseLocation('/prompts/not-a-number', '#answer-abc'), {
      route: 'prompt',
      inviteCode: null,
      promptId: null,
      answerId: null,
    });
  });

  test('parses the /table route from the path and the hash', () => {
    assert.deepEqual(parseLocation('/table', ''), { route: 'table', inviteCode: null });
    assert.deepEqual(parseLocation('/table/', ''), { route: 'table', inviteCode: null });
    assert.deepEqual(parseLocation('/', '#/table'), { route: 'table', inviteCode: null });
  });
});
