import type { Request } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { WallPrompt } from '../types.ts';
import { validatePromptId } from './validation.ts';
import { getPromptById } from './wall.ts';

export const DEFAULT_TITLE = 'TwoTable — Written by people. Read by people.';
export const DEFAULT_DESCRIPTION =
  "A shared wall of prompts answered by real people, not AI. Read each other's answers, post under your name or anonymously.";
export const OG_IMAGE_PATH = '/og-image.png';

export interface PageMeta {
  title: string;
  description: string;
  canonicalUrl: string;
  ogTitle: string;
  ogDescription: string;
  ogUrl: string;
  ogType: 'website' | 'article';
  ogImage: string;
  twitterCard: 'summary_large_image';
}

/** Escape user-authored strings for safe interpolation into HTML text and attribute values. */
export function escapeHtml(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncate(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function answerSummary(count: number): string {
  if (count <= 0) {
    return 'No answers yet';
  }
  if (count === 1) {
    return '1 answer';
  }
  return `${count} answers`;
}

export function resolveOrigin(req: Pick<Request, 'protocol' | 'get'>, configuredOrigin?: string): string {
  const configured = (configuredOrigin ?? process.env.APP_ORIGIN ?? '').trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to request host.
    }
  }
  const host = req.get('host');
  if (host) {
    return `${req.protocol}://${host}`;
  }
  return 'https://curiousdates.com';
}

export function buildDefaultMeta(origin: string, pathname = '/'): PageMeta {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const url = `${cleanOrigin}${cleanPath}`;
  return {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    canonicalUrl: url,
    ogTitle: DEFAULT_TITLE,
    ogDescription: DEFAULT_DESCRIPTION,
    ogUrl: url,
    ogType: 'website',
    ogImage: `${cleanOrigin}${OG_IMAGE_PATH}`,
    twitterCard: 'summary_large_image',
  };
}

export function buildPromptMeta(prompt: WallPrompt, origin: string): PageMeta {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const url = `${cleanOrigin}/prompts/${prompt.id}`;
  const promptText = prompt.text.replace(/\s+/g, ' ').trim();
  const title = `${truncate(promptText, 120)} — TwoTable`;

  const topAnswer = prompt.answers.length > 0 ? prompt.answers[0] : undefined;
  const description = topAnswer
    ? `${truncate(promptText, 120)} — ${answerSummary(prompt.answerCount)}. "${truncate(topAnswer.text, 100)}"`
    : `${truncate(promptText, 160)} — ${answerSummary(prompt.answerCount)} on TwoTable.`;

  return {
    title,
    description,
    canonicalUrl: url,
    ogTitle: title,
    ogDescription: description,
    ogUrl: url,
    ogType: 'article',
    ogImage: `${cleanOrigin}${OG_IMAGE_PATH}`,
    twitterCard: 'summary_large_image',
  };
}

export function buildNotFoundMeta(origin: string): PageMeta {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const url = `${cleanOrigin}/`;
  return {
    title: 'Prompt not found — TwoTable',
    description: DEFAULT_DESCRIPTION,
    canonicalUrl: url,
    ogTitle: 'Prompt not found — TwoTable',
    ogDescription: DEFAULT_DESCRIPTION,
    ogUrl: url,
    ogType: 'website',
    ogImage: `${cleanOrigin}${OG_IMAGE_PATH}`,
    twitterCard: 'summary_large_image',
  };
}

function replaceOrInsert(html: string, pattern: RegExp, tag: string): string {
  if (pattern.test(html)) {
    return html.replace(pattern, () => tag);
  }
  return html.replace(/<\/head>/i, () => `    ${tag}\n  </head>`);
}

/** Replace title, canonical, description, Open Graph, and Twitter Card tags in an HTML shell. */
export function injectHtmlMeta(html: string, meta: PageMeta): string {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const canonicalUrl = escapeHtml(meta.canonicalUrl);
  const ogTitle = escapeHtml(meta.ogTitle);
  const ogDescription = escapeHtml(meta.ogDescription);
  const ogUrl = escapeHtml(meta.ogUrl);
  const ogType = escapeHtml(meta.ogType);
  const ogImage = escapeHtml(meta.ogImage);
  const twitterCard = escapeHtml(meta.twitterCard);

  let out = html;
  out = replaceOrInsert(out, /<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`);
  out = replaceOrInsert(
    out,
    /<meta\s+name="description"[\s\S]*?\/?>/i,
    `<meta name="description" content="${description}" />`,
  );
  out = replaceOrInsert(
    out,
    /<link\s+rel="canonical"[\s\S]*?\/?>/i,
    `<link rel="canonical" href="${canonicalUrl}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+property="og:title"[\s\S]*?\/?>/i,
    `<meta property="og:title" content="${ogTitle}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+property="og:description"[\s\S]*?\/?>/i,
    `<meta property="og:description" content="${ogDescription}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+property="og:url"[\s\S]*?\/?>/i,
    `<meta property="og:url" content="${ogUrl}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+property="og:type"[\s\S]*?\/?>/i,
    `<meta property="og:type" content="${ogType}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+property="og:image"[\s\S]*?\/?>/i,
    `<meta property="og:image" content="${ogImage}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+name="twitter:card"[\s\S]*?\/?>/i,
    `<meta name="twitter:card" content="${twitterCard}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+name="twitter:title"[\s\S]*?\/?>/i,
    `<meta name="twitter:title" content="${ogTitle}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+name="twitter:description"[\s\S]*?\/?>/i,
    `<meta name="twitter:description" content="${ogDescription}" />`,
  );
  out = replaceOrInsert(
    out,
    /<meta\s+name="twitter:image"[\s\S]*?\/?>/i,
    `<meta name="twitter:image" content="${ogImage}" />`,
  );
  return out;
}

export function renderPromptPageHtml(
  db: DatabaseSync,
  rawId: string,
  htmlTemplate: string,
  origin: string,
): { status: 200 | 404; html: string } {
  const parsed = validatePromptId(rawId);
  if (!parsed.ok) {
    return { status: 404, html: injectHtmlMeta(htmlTemplate, buildNotFoundMeta(origin)) };
  }
  const prompt = getPromptById(db, parsed.value);
  if (!prompt) {
    return { status: 404, html: injectHtmlMeta(htmlTemplate, buildNotFoundMeta(origin)) };
  }
  return { status: 200, html: injectHtmlMeta(htmlTemplate, buildPromptMeta(prompt, origin)) };
}
