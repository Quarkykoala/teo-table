/** Typed fetch helpers for the wall API. Every call either resolves with typed data or throws ApiError. */

import { READING_VERSION } from './legal';
import type {
  GeneratedRecoveryCodes,
  InviteLookup,
  InviteView,
  MePosts,
  OperatorInfo,
  PasskeyView,
  PostInput,
  RecoveryCodesStatus,
  ReportItemType,
  ReportResult,
  RoomCurrent,
  RoomInviteState,
  RoomMessage,
  TableAnswerInput,
  TableCurrent,
  TableDraftResult,
  TableJoinResult,
  TableReportResult,
  TableView,
  WaitlistResponse,
  WallAnswer,
  WallPage,
  WallPrompt,
  WallSort,
  WallUser,
  DropState,
  GrowResult,
  LoveMapView,
  MapAnswerInput,
  OverlapResult,
  SharedMapInfo,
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

export type UnauthorizedListener = () => void;

const unauthorizedListeners = new Set<UnauthorizedListener>();

/** Registers a listener invoked whenever an API request returns HTTP 401. */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    try {
      listener();
    } catch {
      // Keep notifying other listeners even if one throws.
    }
  }
}

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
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
    if (response.status === 401) {
      notifyUnauthorized();
    }
    const fallback =
      response.status === 401
        ? 'Your session expired. Sign in with your passkey to continue.'
        : 'Something went wrong. Please try again.';
    const message = readServerError(payload) ?? fallback;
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

export interface MeUpdate {
  displayName?: string;
  country?: string | null;
}

/** Updates any editable part of your account via `POST /api/me`. */
export function updateMe(input: MeUpdate): Promise<WallUser> {
  return request<WallUser>('/api/me', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** Confirms 18+ and the current terms, for members who joined before them. */
export function acceptAgreement(): Promise<WallUser> {
  return request<WallUser>('/api/me/agreement', {
    method: 'POST',
    body: JSON.stringify({ adult: true, acceptTerms: true }),
  });
}

/** Everything stored about you. Needs a recent passkey check. */
export function exportMyData(): Promise<unknown> {
  return request<unknown>('/api/me/export');
}

/** Permanently deletes your account. Needs a recent passkey check. */
export function deleteMyAccount(): Promise<{ deleted: true }> {
  return request<{ deleted: true }>('/api/me', { method: 'DELETE' });
}

export function getOperator(): Promise<OperatorInfo> {
  return request<OperatorInfo>('/api/legal');
}

export function updateDisplayName(displayName: string): Promise<WallUser> {
  return updateMe({ displayName });
}

/** The server's guess at the member's country from their connection, to pre-fill the picker. */
export function getCountryGuess(): Promise<{ country: string | null }> {
  return request<{ country: string | null }>('/api/me/country-guess');
}

/** Picks the ISO 3166-1 alpha-2 country for Table for two; null clears it. */
export function updateCountry(country: string | null): Promise<WallUser> {
  return updateMe({ country });
}

export interface GetWallOptions {
  sort?: WallSort;
  cursor?: string | null;
  before?: number | null;
  limit?: number;
}

export async function getWall(options: GetWallOptions = {}): Promise<WallPage> {
  const { sort = 'activity', cursor = null, before = null, limit = 20 } = options;
  const params = new URLSearchParams();
  params.set('sort', sort);
  if (typeof cursor === 'string' && cursor.length > 0) {
    params.set('cursor', cursor);
  } else if (typeof before === 'number') {
    params.set('before', String(before));
  }
  params.set('limit', String(limit));

  const page = await request<WallPage>(`/api/wall?${params.toString()}`);
  return {
    prompts: page && Array.isArray(page.prompts) ? page.prompts : [],
    daily: page?.daily,
    nextBefore: page && typeof page.nextBefore === 'number' ? page.nextBefore : null,
    nextCursor: page && typeof page.nextCursor === 'string' ? page.nextCursor : null,
  };
}

export async function getPrompt(promptId: number): Promise<WallPrompt> {
  const payload = await request<unknown>(`/api/prompts/${promptId}`);
  const prompt = unwrapItem<WallPrompt>(payload, 'prompt');
  if (!prompt || typeof prompt.id !== 'number' || typeof prompt.text !== 'string') {
    throw new ApiError('Prompt not found.', 404);
  }
  return prompt;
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

export function deleteMyPrompt(id: number): Promise<{ deleted: boolean; answersRemoved: number }> {
  return request<{ deleted: boolean; answersRemoved: number }>(`/api/prompts/${id}`, { method: 'DELETE' });
}

export function deleteMyAnswer(id: number): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/answers/${id}`, { method: 'DELETE' });
}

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

/** The start and finish of one passkey ceremony; the browser part lives in passkey.ts. */
/** The two ticks on the join form. The server refuses to start without both. */
export interface JoinConsents {
  adult: boolean;
  acceptTerms: boolean;
}

export function beginJoin(
  inviteCode: string,
  displayName: string,
  consents: JoinConsents,
): Promise<{ ceremonyId: string; options: unknown }> {
  return request('/api/auth/register/options', {
    method: 'POST',
    body: JSON.stringify({ inviteCode, displayName, ...consents }),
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

// ---------- table for two ----------

export function joinTable(): Promise<TableJoinResult> {
  return request<TableJoinResult>('/api/tables/join', {
    method: 'POST',
    body: '{}',
  });
}

export function leaveTableQueue(): Promise<{ left: boolean }> {
  return request<{ left: boolean }>('/api/tables/queue', { method: 'DELETE' });
}

export function getCurrentTable(): Promise<TableCurrent> {
  return request<TableCurrent>('/api/tables/current');
}

export function sendTableDraft(tableId: string, text: string): Promise<TableDraftResult> {
  return request<TableDraftResult>(`/api/tables/${encodeURIComponent(tableId)}/draft`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
}

export function submitTableAnswer(
  tableId: string,
  input: TableAnswerInput,
): Promise<{ table: TableView }> {
  return request<{ table: TableView }>(`/api/tables/${encodeURIComponent(tableId)}/answer`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function reportTable(tableId: string): Promise<TableReportResult> {
  return request<TableReportResult>(`/api/tables/${encodeURIComponent(tableId)}/report`, {
    method: 'POST',
    body: '{}',
  });
}

// ---------- rooms after a table (spec 007) ----------

export function decideRoom(tableId: string, decision: 'yes' | 'no'): Promise<{ invite: RoomInviteState }> {
  return request<{ invite: RoomInviteState }>(`/api/tables/${encodeURIComponent(tableId)}/room`, {
    method: 'POST',
    body: JSON.stringify({ decision }),
  });
}

export function getCurrentRoom(after?: number): Promise<RoomCurrent> {
  const query = after !== undefined && after > 0 ? `?after=${after}` : '';
  return request<RoomCurrent>(`/api/rooms/current${query}`);
}

export function sendRoomMessage(roomId: string, input: TableAnswerInput): Promise<{ message: RoomMessage }> {
  return request<{ message: RoomMessage }>(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function leaveRoom(roomId: string, block: boolean): Promise<{ left: boolean }> {
  return request<{ left: boolean }>(`/api/rooms/${encodeURIComponent(roomId)}/leave`, {
    method: 'POST',
    body: JSON.stringify({ block }),
  });
}

export function reportRoom(roomId: string): Promise<{ reported: boolean }> {
  return request<{ reported: boolean }>(`/api/rooms/${encodeURIComponent(roomId)}/report`, {
    method: 'POST',
    body: '{}',
  });
}

// ---------- the Identity Map and the nightly drop (spec 009) ----------

type MapReply = Promise<{ map: LoveMapView | null }>;

const send = <T,>(path: string, method: 'POST' | 'DELETE', body: unknown = {}): Promise<T> =>
  request<T>(path, { method, body: JSON.stringify(body) });

export const getLoveMap = (): Promise<{ map: LoveMapView | null; canRead: boolean }> => request('/api/love-map');
/** A yes to “Let AI read what I write” only comes with a first map; making it again keeps the member's choice. */
export const saveLoveMap = (answers: MapAnswerInput[], saysYes = false): MapReply =>
  send('/api/love-map', 'POST', { answers, readingVersion: saysYes ? READING_VERSION : undefined });
export const setMapReading = (on: boolean): MapReply =>
  on ? send('/api/love-map/reading', 'POST', { readingVersion: READING_VERSION }) : send('/api/love-map/reading', 'DELETE');
export const getSuggestedPrompts = (): Promise<{ prompts: WallPrompt[] }> => request('/api/wall/suggested');
export const growLoveMap = (answer: MapAnswerInput): Promise<GrowResult> => send('/api/love-map/grow', 'POST', answer);
export const deleteLoveMap = (): MapReply => send('/api/love-map', 'DELETE');
export const removeLoveNode = (id: number): MapReply => send(`/api/love-map/nodes/${id}`, 'DELETE');
export const setMapLink = (on: boolean): MapReply => send('/api/love-map/link', 'POST', { on });

export const getSharedMap = (token: string): Promise<SharedMapInfo> =>
  request(`/api/overlap/${encodeURIComponent(token)}`);
export const compareWithSharedMap = (
  token: string,
  input: { answers: MapAnswerInput[] } | { useMyMap: true },
): Promise<OverlapResult> => send(`/api/overlap/${encodeURIComponent(token)}`, 'POST', input);

export const getDrop = (): Promise<DropState> => request('/api/drop');
export const saveDropSeat = (): Promise<DropState> => send('/api/drop/seat', 'POST');
export const giveUpDropSeat = (): Promise<DropState> => send('/api/drop/seat', 'DELETE');
export const askDropQuestion = (tableId: string, input: Omit<MapAnswerInput, 'question'>): Promise<DropState> =>
  send(`/api/drop/tables/${encodeURIComponent(tableId)}/question`, 'POST', input);
export const leaveDropTable = (tableId: string, how: 'pass' | 'report'): Promise<DropState> =>
  send(`/api/drop/tables/${encodeURIComponent(tableId)}/${how}`, 'POST');
