/** Pure helpers for building and sharing TwoTable invite links and preview copy. */

export const INVITE_PREVIEW_DESCRIPTION = 'A shared wall of prompts answered by real people, not AI.';

function cleanInviteCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]/g, '');
}

export function inviteLink(code: string, origin: string = window.location.origin): string {
  const cleaned = cleanInviteCode(code);
  return `${origin.replace(/\/+$/, '')}/join/${cleaned || code.trim()}`;
}

/** ABCDEFGHJK -> ABCDE-FGHJK: easier to read out and type. The dash is optional when joining. */
export function displayInviteCode(code: string): string {
  const cleaned = cleanInviteCode(code);
  return cleaned.length === 10 ? `${cleaned.slice(0, 5)}-${cleaned.slice(5)}` : code.trim().toUpperCase();
}

export function invitePreviewTitle(inviterName?: string | null): string {
  const trimmed = inviterName?.trim();
  return trimmed ? `${trimmed} invited you to TwoTable` : "You're invited to TwoTable";
}

export function inviteShareText(inviterName?: string | null): string {
  return `${invitePreviewTitle(inviterName)} — a shared wall of prompts answered by real people, not AI.`;
}

export function inviteShareMessage(code: string, inviterName?: string | null, origin?: string): string {
  return `${inviteShareText(inviterName)}\n${inviteLink(code, origin)}`;
}

export type ShareInviteOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

export interface ShareInviteOptions {
  code: string;
  inviterName?: string | null;
  origin?: string;
  share?: (data: ShareData) => Promise<void>;
  writeClipboard?: (text: string) => Promise<void>;
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError';
}

/**
 * Shares an invite with the Web Share API when supported, and falls back to copying a
 * TwoTable invitation message + link to the clipboard on unsupported browsers.
 */
export async function shareOrCopyInvite(options: ShareInviteOptions): Promise<ShareInviteOutcome> {
  const url = inviteLink(options.code, options.origin);
  const title = invitePreviewTitle(options.inviterName);
  const text = inviteShareText(options.inviterName);

  const shareFn =
    options.share ??
    (typeof navigator !== 'undefined' && typeof navigator.share === 'function'
      ? (data: ShareData) => navigator.share(data)
      : undefined);

  if (shareFn) {
    try {
      await shareFn({ title, text, url });
      return 'shared';
    } catch (error) {
      if (isAbortError(error)) {
        return 'cancelled';
      }
      // Fall through to clipboard copy if native share failed unexpectedly.
    }
  }

  const writeClipboard =
    options.writeClipboard ??
    (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function'
      ? (value: string) => navigator.clipboard.writeText(value)
      : undefined);

  if (!writeClipboard) {
    return 'failed';
  }

  try {
    await writeClipboard(inviteShareMessage(options.code, options.inviterName, options.origin));
    return 'copied';
  } catch {
    return 'failed';
  }
}
