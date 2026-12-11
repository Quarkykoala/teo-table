/** Typed fetch helpers for the wall API. Every call either resolves with typed data or throws ApiError. */

import type {
  GeneratedRecoveryCodes,
  InviteLookup,
  InviteView,
  MePosts,
  PasskeyView,
  PostInput,
  RecoveryCodesStatus,
  ReportItemType,
  ReportResult,
  WallAnswer,
  WallPage,
  WallPrompt,
  WallUser,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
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

function readServerCode(payload: unknown): string | undefined {
  if (payload && typeof payload === 'object' && 'code' in payload) {
    const value = (payload as { code: unknown }).code;
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  } catch {
    throw new ApiError('Could not reach the wall. Check your connection and try again.', 0);
  }

  let payload: unknown = null;
  const raw = await response.text();
  if (raw.length > 0) {
    try {
      payload = JSON.parse(raw) as unknown;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message = readServerError(payload) ?? `Request failed (${response.status}).`;
    throw new ApiError(message, response.status, readServerCode(payload));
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

export function listMyInvites(): Promise<{ invites: InviteView[]; invitesLeft: number }> {
  return request<{ invites: InviteView[]; invitesLeft: number }>('/api/invites');
}

export function createInvite(): Promise<{ code: string; invitesLeft: number }> {
  return request<{ code: string; invitesLeft: number }>('/api/invites', { method: 'POST', body: '{}' });
}

/** The start and finish of one passkey ceremony; the browser part lives in passkey.ts. */
export function beginJoin(inviteCode: string, displayName: string): Promise<{ ceremonyId: string; options: unknown }> {
  return request('/api/auth/register/options', {
    method: 'POST',
    body: JSON.stringify({ inviteCode, displayName }),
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

// ---------- passkey management & recovery ----------

export function listMyPasskeys(): Promise<{ passkeys: PasskeyView[]; needsReauth: boolean }> {
  return request<{ passkeys: PasskeyView[]; needsReauth: boolean }>('/api/auth/passkeys');
}

export function beginReauth(): Promise<{ ceremonyId: string; options: unknown }> {
  return request('/api/auth/reauth/options', { method: 'POST', body: '{}' });
}

export function finishReauth(ceremonyId: string, response: unknown): Promise<{ ok: boolean }> {
  return request('/api/auth/reauth/verify', {
    method: 'POST',
    body: JSON.stringify({ ceremonyId, response }),
  });
}

export function beginAddPasskey(label?: string): Promise<{ ceremonyId: string; options: unknown }> {
  return request('/api/auth/passkeys/options', {
    method: 'POST',
    body: JSON.stringify(label ? { label } : {}),
  });
}

export function finishAddPasskey(
  ceremonyId: string,
  response: unknown,
  label?: string,
): Promise<{ passkey: PasskeyView }> {
  return request<{ passkey: PasskeyView }>('/api/auth/passkeys/verify', {
    method: 'POST',
    body: JSON.stringify(label ? { ceremonyId, response, label } : { ceremonyId, response }),
  });
}

export function renamePasskey(id: string, label: string): Promise<{ passkey: PasskeyView }> {
  return request<{ passkey: PasskeyView }>(`/api/auth/passkeys/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ label }),
  });
}

export function deletePasskey(id: string): Promise<{ deleted: boolean; signedOutCurrent: boolean }> {
  return request<{ deleted: boolean; signedOutCurrent: boolean }>(
    `/api/auth/passkeys/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export function getRecoveryCodesStatus(): Promise<RecoveryCodesStatus> {
  return request<RecoveryCodesStatus>('/api/auth/recovery-codes/status');
}

export function regenerateRecoveryCodes(): Promise<GeneratedRecoveryCodes> {
  return request<GeneratedRecoveryCodes>('/api/auth/recovery-codes/regenerate', {
    method: 'POST',
    body: '{}',
  });
}

export function beginRecovery(
  displayName: string,
  recoveryCode: string,
): Promise<{ ceremonyId: string; options: unknown; remainingCodes: number }> {
  return request('/api/auth/recovery/options', {
    method: 'POST',
    body: JSON.stringify({ displayName, recoveryCode }),
  });
}

export function finishRecovery(ceremonyId: string, response: unknown, label?: string): Promise<WallUser> {
  return request<WallUser>('/api/auth/recovery/verify', {
    method: 'POST',
    body: JSON.stringify(label ? { ceremonyId, response, label } : { ceremonyId, response }),
  });
}
