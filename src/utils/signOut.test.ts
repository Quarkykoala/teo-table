import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ApiError } from '../api.ts';
import type { WallUser } from '../types.ts';
import { executeSignOut } from './signOut.ts';

const signedOutUser: WallUser = { signedIn: false, displayName: null, invitesLeft: 0 };
const signedInUser: WallUser = { signedIn: true, displayName: 'Alex', invitesLeft: 2 };

describe('executeSignOut()', () => {
  test('returns signedOut: true when POST /api/auth/signout succeeds', async () => {
    let getMeCalled = false;
    const outcome = await executeSignOut({
      signOut: async () => signedOutUser,
      getMe: async () => {
        getMeCalled = true;
        return signedOutUser;
      },
    });

    assert.deepEqual(outcome, { signedOut: true, user: signedOutUser });
    assert.equal(getMeCalled, false);
  });

  test('preserves session and surfaces error on HTTP 500 without calling getMe()', async () => {
    let getMeCalled = false;
    const outcome = await executeSignOut({
      signOut: async () => {
        throw new ApiError('Internal server error', 500);
      },
      getMe: async () => {
        getMeCalled = true;
        return signedOutUser;
      },
    });

    assert.deepEqual(outcome, { signedOut: false, error: 'Internal server error' });
    assert.equal(getMeCalled, false);
  });

  test('recovers via GET /api/me on timeout (408) when server already signed out', async () => {
    let getMeCalled = false;
    const outcome = await executeSignOut({
      signOut: async () => {
        throw new ApiError('The request timed out. Please try again.', 408);
      },
      getMe: async () => {
        getMeCalled = true;
        return signedOutUser;
      },
    });

    assert.equal(getMeCalled, true);
    assert.deepEqual(outcome, { signedOut: true, user: signedOutUser });
  });

  test('recovers via GET /api/me on network error (0) when server already signed out', async () => {
    let getMeCalled = false;
    const outcome = await executeSignOut({
      signOut: async () => {
        throw new ApiError('Could not reach the wall. Check your connection and try again.', 0);
      },
      getMe: async () => {
        getMeCalled = true;
        return signedOutUser;
      },
    });

    assert.equal(getMeCalled, true);
    assert.deepEqual(outcome, { signedOut: true, user: signedOutUser });
  });

  test('keeps session and surfaces error on timeout when GET /api/me shows session is still active', async () => {
    const outcome = await executeSignOut({
      signOut: async () => {
        throw new ApiError('The request timed out. Please try again.', 408);
      },
      getMe: async () => signedInUser,
    });

    assert.deepEqual(outcome, {
      signedOut: false,
      error: 'The request timed out. Please try again.',
    });
  });

  test('keeps session and surfaces original error when both signOut and GET /api/me fail', async () => {
    const outcome = await executeSignOut({
      signOut: async () => {
        throw new ApiError('Could not reach the wall. Check your connection and try again.', 0);
      },
      getMe: async () => {
        throw new ApiError('Still offline', 0);
      },
    });

    assert.deepEqual(outcome, {
      signedOut: false,
      error: 'Could not reach the wall. Check your connection and try again.',
    });
  });
});
