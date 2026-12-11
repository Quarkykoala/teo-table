/** Sign-out flow with GET /api/me recovery on timeout or network failure. */

import { ApiError, errorMessage } from '../api';
import type { WallUser } from '../types';

export type SignOutOutcome =
  | { signedOut: true; user: WallUser }
  | { signedOut: false; error: string };

export interface SignOutDeps {
  signOut: () => Promise<WallUser>;
  getMe: () => Promise<WallUser>;
}

/**
 * Attempts to sign out. On HTTP errors, preserves the current session and returns the error.
 * On timeout (408) or network errors (0), checks GET /api/me in case the server already
 * cleared the session before the response reached the client.
 */
export async function executeSignOut({ signOut, getMe }: SignOutDeps): Promise<SignOutOutcome> {
  try {
    const user = await signOut();
    return { signedOut: true, user };
  } catch (err) {
    if (err instanceof ApiError && (err.status === 408 || err.status === 0)) {
      try {
        const current = await getMe();
        if (current.signedIn === false) {
          return { signedOut: true, user: current };
        }
      } catch {
        // Verification failed; surface the original sign-out error.
      }
    }
    return { signedOut: false, error: errorMessage(err) };
  }
}
