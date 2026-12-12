/**
 * Server-side Open Graph, Twitter Card, and canonical metadata for /join/:code invite links.
 *
 * Keeps metadata generation pure, XSS-safe, and bounded by a short timeout so social unfurlers
 * always get a fast, valid TwoTable preview card without leaking private user data or whether
 * an invalid code was previously claimed.
 */

import type { Request } from 'express';
import type { InviteLookup } from './accounts.ts';

export const INVITE_LOOKUP_TIMEOUT_MS = 100;
export const OG_IMAGE_PATH = '/og-invite.png';
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_ALT = 'A blue-ink drawing of people talking across a café table on warm paper — TwoTable';
export const INVITE_DESCRIPTION =
  'A shared wall of prompts answered by real people, not AI. Join with this invite link to ask and answer.';
export const GENERIC_INVITE_TITLE = "You're invited to TwoTable";

export interface InvitePageMetadata {
  title: string;
  description: string;
  url: string;
  siteName: string;
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  imageAlt: string;
}

const HTML_ATTR_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '"': '&quot;',
  "'": '&#39;',
  '<': '&lt;',
  '>': '&gt;',
};

const HTML_TEXT_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
};

/** Escapes a string for safe inclusion inside a double-quoted HTML attribute value. */
export function escapeHtmlAttr(value: string): string {
  return value.replace(/[&"'<>]/g, (char) => HTML_ATTR_ESCAPES[char] ?? char);
}

/** Escapes a string for safe inclusion inside HTML element text (e.g. <title>). */
export function escapeHtmlText(value: string): string {
  return value.replace(/[&<>]/g, (char) => HTML_TEXT_ESCAPES[char] ?? char);
}

/** Parses and normalizes a configured origin URL, returning null if absent or invalid. */
export function normalizeOrigin(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the public origin for metadata URLs:
 * 1. Explicit configuredOrigin (e.g. options.publicOrigin / PUBLIC_APP_ORIGIN)
 * 2. Fallback origin (e.g. options.origin / APP_ORIGIN)
 * 3. Incoming request protocol + host
 */
export function resolvePublicOrigin(
  req: Pick<Request, 'protocol' | 'get'>,
  configuredOrigin?: string,
  fallbackOrigin?: string,
): string {
  const fromConfig = normalizeOrigin(configuredOrigin) ?? normalizeOrigin(fallbackOrigin);
  if (fromConfig) {
    return fromConfig;
  }
  const host = req.get('host') ?? 'localhost';
  return normalizeOrigin(`${req.protocol}://${host}`) ?? 'https://curiousdates.com';
}

/**
 * Runs an invite lookup with a short timeout (default 100 ms) and error handling,
 * falling back to generic invalid metadata if the lookup throws or exceeds the budget.
 */
export async function lookupInviteWithTimeout(
  lookup: (code: string) => InviteLookup | Promise<InviteLookup>,
  code: string,
  timeoutMs: number = INVITE_LOOKUP_TIMEOUT_MS,
): Promise<InviteLookup> {
  const fallback: InviteLookup = { valid: false, inviterName: null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race<InviteLookup>([
      Promise.resolve().then(() => lookup(code)),
      new Promise<InviteLookup>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
        timer.unref?.();
      }),
    ]);
    if (!result || typeof result.valid !== 'boolean') {
      return fallback;
    }
    return {
      valid: result.valid,
      inviterName: typeof result.inviterName === 'string' ? result.inviterName : null,
    };
  } catch {
    return fallback;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function buildInviteMetadata(input: {
  lookup: InviteLookup;
  origin: string;
  rawCode: string;
}): InvitePageMetadata {
  const inviterName = input.lookup.valid ? input.lookup.inviterName?.trim() : '';
  const title = inviterName ? `${inviterName} invited you to TwoTable` : GENERIC_INVITE_TITLE;
  const normalizedOrigin = input.origin.replace(/\/+$/, '');
  const encodedCode = encodeURIComponent(input.rawCode);

  return {
    title,
    description: INVITE_DESCRIPTION,
    url: `${normalizedOrigin}/join/${encodedCode}`,
    siteName: 'TwoTable',
    imageUrl: `${normalizedOrigin}${OG_IMAGE_PATH}`,
    imageWidth: OG_IMAGE_WIDTH,
    imageHeight: OG_IMAGE_HEIGHT,
    imageAlt: OG_IMAGE_ALT,
  };
}

/**
 * Replaces default head metadata in index.html with invite-specific escaped OG, Twitter,
 * title, description, and canonical tags without leaving duplicate tags behind.
 */
export function injectHeadMetadata(html: string, meta: InvitePageMetadata): string {
  const stripped = html
    .replace(/<title>[\s\S]*?<\/title>\s*/gi, '')
    .replace(/<meta\b[^>]*\bname=["']description["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*\bproperty=["']og:[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*\bname=["']twitter:[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>\s*/gi, '');

  const tags = [
    `    <title>${escapeHtmlText(meta.title)}</title>`,
    `    <meta name="description" content="${escapeHtmlAttr(meta.description)}" />`,
    `    <meta property="og:title" content="${escapeHtmlAttr(meta.title)}" />`,
    `    <meta property="og:description" content="${escapeHtmlAttr(meta.description)}" />`,
    `    <meta property="og:type" content="website" />`,
    `    <meta property="og:url" content="${escapeHtmlAttr(meta.url)}" />`,
    `    <meta property="og:site_name" content="${escapeHtmlAttr(meta.siteName)}" />`,
    `    <meta property="og:image" content="${escapeHtmlAttr(meta.imageUrl)}" />`,
    `    <meta property="og:image:width" content="${meta.imageWidth}" />`,
    `    <meta property="og:image:height" content="${meta.imageHeight}" />`,
    `    <meta property="og:image:alt" content="${escapeHtmlAttr(meta.imageAlt)}" />`,
    `    <meta name="twitter:card" content="summary_large_image" />`,
    `    <meta name="twitter:title" content="${escapeHtmlAttr(meta.title)}" />`,
    `    <meta name="twitter:description" content="${escapeHtmlAttr(meta.description)}" />`,
    `    <meta name="twitter:image" content="${escapeHtmlAttr(meta.imageUrl)}" />`,
    `    <link rel="canonical" href="${escapeHtmlAttr(meta.url)}" />`,
  ].join('\n');

  if (/<\/head>/i.test(stripped)) {
    return stripped.replace(/<\/head>/i, `${tags}\n  </head>`);
  }
  return `${tags}\n${stripped}`;
}
