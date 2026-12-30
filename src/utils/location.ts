/** Safe client-side URL parsing for TwoTable routes. */

import type { WallRoute } from '../components/Header';

export interface WallLocation {
  route: WallRoute;
  /** The decoded invite code on /join/CODE, or null when missing or malformed. */
  inviteCode: string | null;
  /** The prompt id on /prompts/:id, or null if missing/invalid. */
  promptId?: number | null;
  /** Optional answer id targeted via #answer-:answerId. */
  answerId?: number | null;
  /** The shared map on /overlap/:token. */
  mapToken?: string;
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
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
  const promptMatch = /^\/prompts\/([^/]+)\/?$/.exec(pathname);
  if (promptMatch) {
    const answerMatch = /^#answer-(\d+)$/.exec(hash);
    return {
      route: 'prompt',
      inviteCode: null,
      promptId: parsePositiveInt(promptMatch[1]),
      answerId: answerMatch ? parsePositiveInt(answerMatch[1]) : null,
    };
  }
  if (/^\/table\/?$/.test(pathname)) {
    return { route: 'table', inviteCode: null };
  }
  if (/^\/map\/?$/.test(pathname)) {
    return { route: 'map', inviteCode: null };
  }
  const overlap = /^\/overlap\/([A-Za-z0-9_-]+)\/?$/.exec(pathname);
  if (overlap) {
    return { route: 'overlap', inviteCode: null, mapToken: overlap[1] };
  }
  const legal = /^\/(privacy|terms)\/?$/.exec(pathname);
  if (legal && !hash.startsWith('#/')) {
    return { route: legal[1] as 'privacy' | 'terms', inviteCode: null };
  }
  const path = hash.replace(/^#/, '').replace(/\/+$/, '');
  if (path === '/me') {
    return { route: 'me', inviteCode: null };
  }
  if (path === '/table') {
    return { route: 'table', inviteCode: null };
  }
  return { route: 'wall', inviteCode: null };
}
