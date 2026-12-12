/** Safe client-side URL parsing for TwoTable routes. */

import type { WallRoute } from '../components/Header';

export interface WallLocation {
  route: WallRoute;
  /** The decoded invite code on /join/CODE, or null when missing or malformed. */
  inviteCode: string | null;
}

/** Decodes a URI component without throwing on malformed percent-encoding. */
export function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch (err) {
    if (err instanceof URIError) {
      return null;
    }
    throw err;
  }
}

export function parseLocation(pathname: string, hash: string): WallLocation {
  const join = /^\/join\/([^/]+)\/?$/.exec(pathname);
  if (join) {
    return { route: 'join', inviteCode: safeDecodeURIComponent(join[1]) };
  }
  const path = hash.replace(/^#/, '').replace(/\/+$/, '');
  return { route: path === '/me' ? 'me' : 'wall', inviteCode: null };
}
