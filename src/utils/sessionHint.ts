import type { WallUser } from '../types';

export const SESSION_HINT_KEY = 'tt-signed-in';

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (storage) {
    return storage;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSessionHint(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): boolean {
  try {
    return getStorage(storage)?.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSessionHint(
  signedIn: boolean,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): void {
  try {
    const target = getStorage(storage);
    if (!target) {
      return;
    }
    if (signedIn) {
      target.setItem(SESSION_HINT_KEY, '1');
    } else {
      target.removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function shouldShowHero(
  me: Pick<WallUser, 'signedIn'> | null,
  likelySignedIn: boolean,
): boolean {
  return me === null ? !likelySignedIn : !me.signedIn;
}
