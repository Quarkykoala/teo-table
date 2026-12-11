/** Typed fetch helpers for the wall API. Every call either resolves with typed data or throws ApiError. */

import type {
  InviteLookup,
  InviteView,
  MePosts,
  PostInput,
  ReportItemType,
  ReportResult,
  WaitlistResponse,
  WallAnswer,
  WallPage,
  WallPrompt,
  WallUser,
} from './types';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** Turns any thrown value into a short, human message safe to render inline. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}

function readServerError(payload: unknown): string | null {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const value = (payload as { error: unknown }).error;
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }
  }
  return null;
}

export const DEFAULT_TIMEOUT_MS = 15_000;

export interface ApiRequestInit extends RequestInit {
  timeoutMs?: number;
}

export async function request<T>(path: string, init?: ApiRequestInit): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: callerSignal, ...fetchInit } = init ?? {};
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (fetchInit.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onCallerAbort: (() => void) | null = null;

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      onCallerAbort = () => controller.abort(callerSignal.reason);
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  if (!controller.signal.aborted && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  let response: Response;
  let raw: string;
  try {
    response = await fetch(path, {
      ...fetchInit,
      headers,
      signal: controller.signal,
      credentials: 'same-origin',
    });
    raw = await response.text();
  } catch {
    if (timedOut) {
      throw new ApiError('The request timed out. Please try again.', 408);
    }
    throw new ApiError('Could not reach the wall. Check your connection and try again.', 0);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    if (callerSignal && onCallerAbort) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }

  let payload: unknown = null;
  if (raw.length > 0) {
    try {
      payload = JSON.parse(raw) as unknown;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message = readServerError(payload) ?? `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }

  return payload as T;
}

/**
 * The POST routes answer with the created item wrapped in an object
 * (`{ prompt }` / `{ answer }`), older builds answered with the bare item.
 * Accept both, and hand back null when the payload is unusable.
 */
function unwrapItem<T>(payload: unknown, key: string): T | null {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    const nested = record[key];
    if (nested && typeof nested === 'object') {
      return nested as T;
    }
    return record as T;
  }
  return null;
}

export function getMe(): Promise<WallUser> {
  return request<WallUser>('/api/me');
}

export function updateDisplayName(displayName: string): Promise<WallUser> {
  return request<WallUser>('/api/me', {
    method: 'POST',
    body: JSON.stringify({ displayName }),
  });
}

export async function getWall(before: number | null = null, limit = 20): Promise<WallPage> {
  const params = new URLSearchParams();
  if (typeof before === 'number') {
    params.set('before', String(before));
  }
  params.set('limit', String(limit));

  const page = await request<WallPage>(`/api/wall?${params.toString()}`);
  return {
    prompts: page && Array.isArray(page.prompts) ? page.prompts : [],
    nextBefore: page && typeof page.nextBefore === 'number' ? page.nextBefore : null,
  };
}

export async function postPrompt(input: PostInput): Promise<WallPrompt | null> {
  const payload = await request<unknown>('/api/prompts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return unwrapItem<WallPrompt>(payload, 'prompt');
}

export async function postAnswer(promptId: number, input: PostInput): Promise<WallAnswer | null> {
  const payload = await request<unknown>(`/api/prompts/${promptId}/answers`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return unwrapItem<WallAnswer>(payload, 'answer');
}

export function reportItem(itemType: ReportItemType, itemId: number): Promise<ReportResult> {
  return request<ReportResult>('/api/reports', {
    method: 'POST',
    body: JSON.stringify({ itemType, itemId }),
  });
}

export async function getMyPosts(): Promise<MePosts> {
  const posts = await request<MePosts>('/api/me/posts');
  return {
    prompts: posts && Array.isArray(posts.prompts) ? posts.prompts : [],
    answers: posts && Array.isArray(posts.answers) ? posts.answers : [],
  };
}

// ---------- membership ----------

export function signOut(): Promise<WallUser> {
  return request<WallUser>('/api/auth/signout', { method: 'POST', body: '{}' });
}

export function lookupInvite(code: string): Promise<InviteLookup> {
  return request<InviteLookup>(`/api/invites/${encodeURIComponent(code)}`);
}

export function joinWaitlist(email: string, note?: string, website?: string): Promise<WaitlistResponse> {
  const payload: Record<string, string> = { email };
  if (note && note.trim().length > 0) {
    payload.note = note.trim();
  }
  if (website && website.trim().length > 0) {
    payload.website = website.trim();
  }
  return request<WaitlistResponse>('/api/waitlist', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listMyInvites(): Promise<{ invites: InviteView[]; invitesLeft: number }> {
  return request<{ invites: InviteView[]; invitesLeft: number }>('/api/invites');
}

export function createInvite(): Promise<{ code: string; invitesLeft: number }> {
  return request<{ code: string; invitesLeft: number }>('/api/invites', { method: 'POST', body: '{}' });
}

/** Self-serve email verification and passkey registration. */
export function getSignupStatus(): Promise<{ enabled: boolean }> {
  return request<{ enabled: boolean }>('/api/auth/signup/status');
}

export function startEmailSignup(email: string): Promise<{ verificationId: string; expiresInSeconds: number }> {
  return request<{ verificationId: string; expiresInSeconds: number }>('/api/auth/signup/start', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export function verifySignupEmail(
  input: { verificationId: string; code: string } | { token: string },
): Promise<{ signupToken: string; expiresInSeconds: number }> {
  return request<{ signupToken: string; expiresInSeconds: number }>('/api/auth/signup/verify-email', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** The start and finish of one passkey ceremony; the browser part lives in passkey.ts. */
export function beginJoin(inviteCode: string, displayName: string): Promise<{ ceremonyId: string; options: unknown }> {
  return request('/api/auth/register/options', {
    method: 'POST',
    body: JSON.stringify({ inviteCode, displayName }),
  });
}

export function beginSelfServeJoin(
  signupToken: string,
  displayName: string,
): Promise<{ ceremonyId: string; options: unknown }> {
  return request('/api/auth/register/options', {
    method: 'POST',
    body: JSON.stringify({ signupToken, displayName }),
  });
}

export function finishJoin(ceremonyId: string, response: unknown): Promise<WallUser> {
  return request<WallUser>('/api/auth/register/verify', {
    method: 'POST',
    body: JSON.stringify({ ceremonyId, response }),
  });
}

export function beginSignIn(): Promise<{ ceremonyId: string; options: unknown }> {
  return request('/api/auth/signin/options', { method: 'POST', body: '{}' });
}

export function finishSignIn(ceremonyId: string, response: unknown): Promise<WallUser> {
  return request<WallUser>('/api/auth/signin/verify', {
    method: 'POST',
    body: JSON.stringify({ ceremonyId, response }),
  });
}
