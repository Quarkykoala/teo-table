/** Session-scoped persistence for the post-signup welcome strip. */

export const WELCOME_STORAGE_KEY = 'twotable:post-signup-welcome';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function markWelcomePending(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(WELCOME_STORAGE_KEY, '1');
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function isWelcomePending(storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(WELCOME_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearWelcomePending(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(WELCOME_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

export function welcomeSubtitle(invitesLeft: number): string {
  const safeCount = typeof invitesLeft === 'number' && invitesLeft > 0 ? Math.floor(invitesLeft) : 0;
  if (safeCount === 0) {
    return 'Your passkey is ready. Start by answering a question below.';
  }
  if (safeCount === 1) {
    return 'Your passkey is ready. Start by answering a question below, or share your invite.';
  }
  return `Your passkey is ready. Start by answering a question below, or share one of your ${safeCount} invites.`;
}
