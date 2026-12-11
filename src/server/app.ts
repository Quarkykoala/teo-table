import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { MePosts, ReportResult, WaitlistResponse, WallAnswer, WallPage, WallPrompt, WallUser } from '../types.ts';
import {
  DEFAULT_PROBATION_AGE_MS,
  PROBATIONARY_DAILY_ANSWER_LIMIT,
  PROBATIONARY_POST_WINDOW_MS,
  SESSION_TTL_MS,
  canClaimLegacyUser,
  countRecentAnswers,
  createMemberInvite,
  ensureMemberInvites,
  createSession,
  deleteSession,
  findCredential,
  getAccount,
  listInvites,
  lookupInvite,
  maybePromoteAccount,
  newUserId,
  normalizeInviteCode,
  recordCredentialUse,
  registerAccount,
  registerSelfServeAccount,
  userForSession,
} from './accounts.ts';
import { parseCookies, serializeCookie, type CookieOptions } from './cookies.ts';
import {
  SIGNUP_TOKEN_TTL_MS,
  VERIFICATION_CODE_TTL_MS,
  createEmailVerification,
  defaultSignupEmailSender,
  emailAlreadyRegistered,
  hashEmail,
  lookupSignupToken,
  validateEmail,
  verifyEmailCode,
  verifyEmailMagicToken,
  type SignupEmailSender,
} from './email.ts';
import { credentialIdOf, simpleWebAuthnPasskeys, type PasskeyService, type RelyingParty } from './passkeys.ts';
import {
  SlidingWindowRateLimiter,
  WRITE_RATE_LIMIT_MAX,
  WRITE_RATE_LIMIT_WINDOW_MS,
} from './rateLimit.ts';
import { SEED_AUTHOR_ID } from './seed.ts';
import { setDisplayName } from './users.ts';
import {
  isPlainObject,
  parseBefore,
  parseLimit,
  validateDisplayName,
  validateItemId,
  validateItemType,
  validatePost,
  validatePromptId,
  validateUserId,
  validateWaitlistEmail,
  validateWaitlistNote,
} from './validation.ts';
import {
  enqueueWaitlist,
  suppressWaitlistByEmail,
  suppressWaitlistByToken,
  type SuppressionReason,
} from './waitlist.ts';
import { createAnswer, createPrompt, listOwnPosts, listWall, reportItem } from './wall.ts';

export const SESSION_COOKIE = 'tt_session';
/** The pre-launch cookie identity. Only read, so its posts can move to a new passkey account. */
const LEGACY_COOKIE = 'wall_uid';
const JSON_BODY_LIMIT = '32kb';
const CEREMONY_TTL_MS = 5 * 60_000;
const MAX_PENDING_CEREMONIES = 5_000;

export interface RateLimitOptions {
  max?: number;
  windowMs?: number;
}

export interface CreateAppOptions {
  db: DatabaseSync;
  now?: () => number;
  rateLimit?: RateLimitOptions;
  /** Per-IP cap on writes, on top of the per-person one. */
  ipRateLimit?: RateLimitOptions;
  /** Per-IP cap on reports, so one network cannot mass-hide posts. */
  reportRateLimit?: RateLimitOptions;
  /** Per-IP cap on sign-in, sign-up and invite lookups (guessing invite codes). */
  authRateLimit?: RateLimitOptions;
  /** Per-IP cap on sending verification emails. */
  emailIpRateLimit?: RateLimitOptions;
  /** Per-email-address cap on sending verification emails. */
  emailRateLimit?: RateLimitOptions;
  /** Per-IP cap on waitlist submissions to prevent automated queue flooding. */
  waitlistRateLimit?: RateLimitOptions;
  /** Optional key for AES-256-GCM encryption of waitlist emails at rest. */
  waitlistEncryptionKey?: string;
  /** Optional shared secret protecting POST /api/waitlist/bounce webhook calls. */
  waitlistWebhookSecret?: string;
  /** Production adds Secure cookies, HSTS, CSP, and trusts one proxy hop (Railway, Render, Fly…). */
  production?: boolean;
  /** WebAuthn implementation; tests pass a fake. */
  passkeys?: PasskeyService;
  /** Email delivery implementation for self-serve verification; tests pass a fake. */
  emailSender?: SignupEmailSender;
  /** Kill-switch for self-serve email signup. Defaults to SELF_SERVE_SIGNUP env var (enabled unless 'false'/'0'). */
  selfServeSignup?: boolean | (() => boolean);
  /** Daily answer cap for probationary self-serve accounts (default 5). */
  probationaryDailyAnswerLimit?: number;
  /** Age before a clean probationary account auto-promotes to vouched (default 7 days). */
  probationAgeMs?: number;
  /**
   * The site's public origin, e.g. https://twotable.app. Passkeys are bound to it. Defaults to
   * APP_ORIGIN, then to the origin of each request (fine for localhost and single-domain hosts).
   */
  origin?: string;
}

/** Writes from one network per minute. Generous, because families and offices share an IP. */
export const IP_WRITE_LIMIT_MAX = 40;
/** Reports from one network per hour. */
export const IP_REPORT_LIMIT_MAX = 15;
export const IP_REPORT_LIMIT_WINDOW_MS = 60 * 60_000;
/** Sign-in / sign-up / invite lookups from one network per 10 minutes. */
export const AUTH_LIMIT_MAX = 30;
export const AUTH_LIMIT_WINDOW_MS = 10 * 60_000;
/** Verification emails from one network per 15 minutes. */
export const EMAIL_IP_LIMIT_MAX = 5;
export const EMAIL_LIMIT_WINDOW_MS = 15 * 60_000;
/** Verification emails to one address per 15 minutes. */
export const EMAIL_ADDR_LIMIT_MAX = 3;
/** Waitlist submissions from one network per 15 minutes. */
export const WAITLIST_LIMIT_MAX = 5;
export const WAITLIST_LIMIT_WINDOW_MS = 15 * 60_000;

const WAITLIST_CONFIRMATION_MESSAGE =
  'You’re on the waitlist. We’ll email you a single-use invite link when a seat opens.';

/**
 * The ONNX Runtime is served from our own origin and Transformers.js fetches the voice model
 * from Hugging Face, running WebAssembly in a worker. The policy allows Hugging Face fetches,
 * wasm compilation, and blob scripts and workers (the ONNX runtime loads its glue code from a
 * blob URL inside the worker). Still no inline script.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co blob: data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

interface HttpErrorLike {
  status?: unknown;
  statusCode?: unknown;
}

interface PendingCeremony {
  kind: 'register' | 'signin';
  challenge: string;
  expiresAt: number;
  relyingParty: RelyingParty;
  userId?: string;
  displayName?: string;
  inviteCode?: string;
  signupTokenHash?: string;
  emailHash?: string;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function bodyOf(req: Request): Record<string, unknown> {
  return isPlainObject(req.body) ? req.body : {};
}

function errorStatus(err: unknown): number {
  if (typeof err === 'object' && err !== null) {
    const candidate = err as HttpErrorLike;
    const status =
      typeof candidate.status === 'number'
        ? candidate.status
        : typeof candidate.statusCode === 'number'
          ? candidate.statusCode
          : undefined;
    if (status !== undefined && status >= 400 && status <= 599) {
      return status;
    }
  }
  return 500;
}

function parseOrigin(raw: string | undefined): RelyingParty | null {
  if (!raw) {
    return null;
  }
  try {
    const url = new URL(raw);
    return { origin: url.origin, rpID: url.hostname };
  } catch {
    return null;
  }
}

function wwwAliasFor(rp: RelyingParty | null): string | null {
  if (!rp) {
    return null;
  }
  const host = rp.rpID.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.startsWith('www.') ||
    !host.includes('.') ||
    /^[\d.]+$/.test(host) ||
    host.includes(':')
  ) {
    return null;
  }
  return `www.${host}`;
}

export function createApp(options: CreateAppOptions): express.Express {
  const {
    db,
    now = Date.now,
    rateLimit,
    ipRateLimit,
    reportRateLimit,
    authRateLimit,
    emailIpRateLimit,
    emailRateLimit,
    waitlistRateLimit,
    waitlistEncryptionKey = process.env.WAITLIST_ENCRYPTION_KEY,
    waitlistWebhookSecret = process.env.WAITLIST_WEBHOOK_SECRET,
    production = false,
    passkeys = simpleWebAuthnPasskeys,
    emailSender = defaultSignupEmailSender,
    selfServeSignup,
    probationaryDailyAnswerLimit = PROBATIONARY_DAILY_ANSWER_LIMIT,
    probationAgeMs = DEFAULT_PROBATION_AGE_MS,
  } = options;
  const fixedRelyingParty = parseOrigin(options.origin ?? process.env.APP_ORIGIN);
  const wwwAliasHost = wwwAliasFor(fixedRelyingParty);

  const isSelfServeEnabled = (): boolean => {
    if (typeof selfServeSignup === 'function') {
      return selfServeSignup();
    }
    if (typeof selfServeSignup === 'boolean') {
      return selfServeSignup;
    }
    const raw = process.env.SELF_SERVE_SIGNUP?.trim().toLowerCase();
    return raw !== 'false' && raw !== '0';
  };

  const limiter = new SlidingWindowRateLimiter(
    rateLimit?.max ?? WRITE_RATE_LIMIT_MAX,
    rateLimit?.windowMs ?? WRITE_RATE_LIMIT_WINDOW_MS,
  );
  const ipLimiter = new SlidingWindowRateLimiter(
    ipRateLimit?.max ?? IP_WRITE_LIMIT_MAX,
    ipRateLimit?.windowMs ?? WRITE_RATE_LIMIT_WINDOW_MS,
  );
  const reportLimiter = new SlidingWindowRateLimiter(
    reportRateLimit?.max ?? IP_REPORT_LIMIT_MAX,
    reportRateLimit?.windowMs ?? IP_REPORT_LIMIT_WINDOW_MS,
  );
  const authLimiter = new SlidingWindowRateLimiter(
    authRateLimit?.max ?? AUTH_LIMIT_MAX,
    authRateLimit?.windowMs ?? AUTH_LIMIT_WINDOW_MS,
  );
  const emailIpLimiter = new SlidingWindowRateLimiter(
    emailIpRateLimit?.max ?? EMAIL_IP_LIMIT_MAX,
    emailIpRateLimit?.windowMs ?? EMAIL_LIMIT_WINDOW_MS,
  );
  const emailAddrLimiter = new SlidingWindowRateLimiter(
    emailRateLimit?.max ?? EMAIL_ADDR_LIMIT_MAX,
    emailRateLimit?.windowMs ?? EMAIL_LIMIT_WINDOW_MS,
  );
  const waitlistLimiter = new SlidingWindowRateLimiter(
    waitlistRateLimit?.max ?? WAITLIST_LIMIT_MAX,
    waitlistRateLimit?.windowMs ?? WAITLIST_LIMIT_WINDOW_MS,
  );

  const ceremonies = new Map<string, PendingCeremony>();

  const startCeremony = (ceremony: PendingCeremony): string => {
    const time = now();
    if (ceremonies.size >= MAX_PENDING_CEREMONIES) {
      for (const [id, pending] of ceremonies) {
        if (pending.expiresAt <= time) {
          ceremonies.delete(id);
        }
      }
      // Still full: drop the oldest. Each person only needs theirs for a few seconds.
      while (ceremonies.size >= MAX_PENDING_CEREMONIES) {
        const oldest = ceremonies.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        ceremonies.delete(oldest);
      }
    }
    const id = randomBytes(24).toString('base64url');
    ceremonies.set(id, ceremony);
    return id;
  };

  /** One use only: a ceremony is gone once someone tries to finish it. */
  const takeCeremony = (raw: unknown, kind: PendingCeremony['kind']): PendingCeremony | null => {
    if (typeof raw !== 'string') {
      return null;
    }
    const ceremony = ceremonies.get(raw);
    ceremonies.delete(raw);
    if (!ceremony || ceremony.kind !== kind || ceremony.expiresAt <= now()) {
      return null;
    }
    return ceremony;
  };

  const app = express();
  app.disable('x-powered-by');
  // Gzip everything compressible, including the 27 MB speech engine (about 7 MB gzipped).
  app.use(compression());
  if (production) {
    // TRUST_PROXY=0 when the server faces the internet directly; otherwise trust one hop.
    const hops = Number(process.env.TRUST_PROXY ?? 1);
    app.set('trust proxy', Number.isFinite(hops) ? hops : 1);
  }

  app.use((_req: Request, res: Response, next: NextFunction) => {
    // ONNX threads need cross-origin isolation; `credentialless` keeps Google Fonts and
    // Hugging Face working, and Safari ignores it so iOS stays single-threaded on purpose.
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
    if (production) {
      res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
      // Omit includeSubDomains until www.curiousdates.com has TLS (Namecheap URL Forward is HTTP-only).
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    next();
  });

  if (fixedRelyingParty && wwwAliasHost) {
    app.use((req: Request, res: Response, next: NextFunction) => {
      const requestHost = (req.hostname ?? '').toLowerCase().replace(/\.$/, '');
      if (requestHost === wwwAliasHost) {
        const pathAndQuery = req.originalUrl.startsWith('/') ? req.originalUrl : `/${req.originalUrl}`;
        const status = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
        res.redirect(status, `${fixedRelyingParty.origin}${pathAndQuery}`);
        return;
      }
      next();
    });
  }

  app.use('/api', express.json({ limit: JSON_BODY_LIMIT }));

  const sessionCookie = (value: string, maxAgeSeconds: number): string => {
    const cookieOptions: CookieOptions = {
      httpOnly: true,
      secure: production,
      sameSite: 'lax',
      path: '/',
      maxAge: maxAgeSeconds,
    };
    return serializeCookie(SESSION_COOKIE, value, cookieOptions);
  };

  // Reading is open to everyone. A valid session cookie identifies the person; nothing is
  // written for visitors who only read.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const cookies = parseCookies(req.headers.cookie);
    res.locals.cookies = cookies;
    res.locals.userId = userForSession(db, cookies[SESSION_COOKIE], now());
    next();
  });

  const relyingPartyFor = (req: Request): RelyingParty => {
    if (fixedRelyingParty) {
      return fixedRelyingParty;
    }
    const host = req.get('host') ?? 'localhost';
    const origin = `${req.protocol}://${host}`;
    return { origin, rpID: new URL(origin).hostname };
  };

  const tooMany = (res: Response, retryAfterSeconds: number, what: string): void => {
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({ error: `Too many ${what}. Please wait ${retryAfterSeconds}s and try again.` });
  };

  const clientIp = (req: Request): string => req.ip ?? req.socket.remoteAddress ?? 'unknown';

  const requireMember = (_req: Request, res: Response, next: NextFunction): void => {
    if (typeof res.locals.userId !== 'string') {
      res.status(401).json({ error: 'Sign in with your passkey or join TwoTable to do that.' });
      return;
    }
    next();
  };

  const guardWrites = (req: Request, res: Response, next: NextFunction): void => {
    const verdict = limiter.check(String(res.locals.userId), now());
    if (!verdict.allowed) {
      tooMany(res, verdict.retryAfterSeconds, 'posts');
      return;
    }
    const ipVerdict = ipLimiter.check(clientIp(req), now());
    if (!ipVerdict.allowed) {
      tooMany(res, ipVerdict.retryAfterSeconds, 'posts from this network');
      return;
    }
    next();
  };

  const guardReports = (req: Request, res: Response, next: NextFunction): void => {
    const verdict = reportLimiter.check(clientIp(req), now());
    if (!verdict.allowed) {
      tooMany(res, verdict.retryAfterSeconds, 'reports');
      return;
    }
    next();
  };

  const guardAuth = (req: Request, res: Response, next: NextFunction): void => {
    const verdict = authLimiter.check(clientIp(req), now());
    if (!verdict.allowed) {
      tooMany(res, verdict.retryAfterSeconds, 'sign-in attempts');
      return;
    }
    next();
  };

  const guardWaitlist = (req: Request, res: Response, next: NextFunction): void => {
    const verdict = waitlistLimiter.check(clientIp(req), now());
    if (!verdict.allowed) {
      tooMany(res, verdict.retryAfterSeconds, 'waitlist requests');
      return;
    }
    next();
  };

  const hasValidWebhookSecret = (req: Request): boolean => {
    if (!waitlistWebhookSecret) {
      return false;
    }
    const authHeader = req.get('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const candidate = bearer || (req.get('x-waitlist-webhook-secret') ?? '').trim();
    if (!candidate) {
      return false;
    }
    const expectedBuf = Buffer.from(waitlistWebhookSecret, 'utf8');
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (expectedBuf.length !== candidateBuf.length) {
      return false;
    }
    return timingSafeEqual(expectedBuf, candidateBuf);
  };

  const accountView = (userId: unknown): WallUser => {
    if (typeof userId === 'string') {
      maybePromoteAccount(db, userId, now(), probationAgeMs);
    }
    const account = typeof userId === 'string' ? getAccount(db, userId) : null;
    if (!account) {
      return { signedIn: false, displayName: null, invitesLeft: 0 };
    }
    return {
      signedIn: true,
      displayName: account.displayName,
      invitesLeft: account.invitesLeft,
      trustTier: account.trustTier,
    };
  };

  const signIn = (res: Response, userId: string): void => {
    const token = createSession(db, userId, now());
    res.setHeader('Set-Cookie', sessionCookie(token, Math.floor(SESSION_TTL_MS / 1000)));
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // ---------- identity ----------

  app.get('/api/me', (_req: Request, res: Response) => {
    res.json(accountView(res.locals.userId));
  });

  app.post('/api/me', requireMember, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const displayName = validateDisplayName(bodyOf(req).displayName);
    if (!displayName.ok) {
      res.status(400).json({ error: displayName.error });
      return;
    }
    setDisplayName(db, userId, displayName.value, now());
    res.json(accountView(userId));
  });

  // ---------- invites ----------

  app.get('/api/invites/:code', guardAuth, (req: Request, res: Response) => {
    const code = normalizeInviteCode(req.params.code);
    res.json(code ? lookupInvite(db, code, now()) : { valid: false, inviterName: null });
  });

  // ---------- waitlist ----------

  app.post('/api/waitlist', guardWaitlist, (req: Request, res: Response) => {
    const body = bodyOf(req);
    const honeypot = typeof body.website === 'string' ? body.website.trim() : '';
    if (honeypot.length > 0) {
      // Silently accept honeypot submissions so automated bots cannot detect filtering.
      res.json({ ok: true, message: WAITLIST_CONFIRMATION_MESSAGE } satisfies WaitlistResponse);
      return;
    }

    const email = validateWaitlistEmail(body.email);
    if (!email.ok) {
      res.status(400).json({ error: email.error });
      return;
    }

    const note = validateWaitlistNote(body.note);
    if (!note.ok) {
      res.status(400).json({ error: note.error });
      return;
    }

    enqueueWaitlist(db, { email: email.value, note: note.value }, now(), {
      encryptionKey: waitlistEncryptionKey,
    });

    // Always return the same confirmation response to prevent email enumeration.
    res.json({ ok: true, message: WAITLIST_CONFIRMATION_MESSAGE } satisfies WaitlistResponse);
  });

  const unsubscribePage = (title: string, body: string): string =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${title} — TwoTable</title></head>` +
    `<body style="font-family:Georgia,serif;background:#F7F0E1;color:#22314F;padding:3rem 1.5rem;max-width:34rem;margin:0 auto;">` +
    `<h1 style="font-weight:400;">${title}</h1>${body}` +
    `<p><a href="/" style="color:#B2482E;">Back to TwoTable</a></p></body></html>`;

  const unsubscribeTokenOf = (req: Request): string => {
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const bodyToken = typeof bodyOf(req).token === 'string' ? String(bodyOf(req).token).trim() : '';
    return queryToken || bodyToken;
  };

  // GET never changes state: email security scanners and link previews fetch every link in a
  // message, so a GET that unsubscribed would silently remove people who never clicked. It only
  // shows a confirm button that POSTs back to the same URL (token in the query string, so no
  // form-body parser is needed). Mail clients' RFC 8058 one-click POST hits the same handler.
  app.get('/api/waitlist/unsubscribe', (req: Request, res: Response) => {
    const token = unsubscribeTokenOf(req);
    res.setHeader('Cache-Control', 'no-store');
    if (req.accepts(['html', 'json']) !== 'html') {
      res.status(405).set('Allow', 'POST').json({ error: 'Use POST to unsubscribe.' });
      return;
    }
    if (!token) {
      res.status(400).type('html').send(unsubscribePage('Link incomplete', '<p>This unsubscribe link is missing its token. Please use the link from your invite email.</p>'));
      return;
    }
    const action = `/api/waitlist/unsubscribe?token=${encodeURIComponent(token)}`;
    res
      .status(200)
      .type('html')
      .send(
        unsubscribePage(
          'Unsubscribe from TwoTable invites?',
          `<p>You will not receive any more waitlist emails from TwoTable.</p>` +
            `<form method="post" action="${escapeHtmlAttr(action)}">` +
            `<button type="submit" style="font:inherit;font-size:1rem;min-height:44px;padding:0.6rem 1.4rem;border:0;border-radius:999px;background:#22314F;color:#F7F0E1;cursor:pointer;">Unsubscribe</button>` +
            `</form>`,
        ),
      );
  });

  app.post('/api/waitlist/unsubscribe', (req: Request, res: Response) => {
    const token = unsubscribeTokenOf(req);
    if (token) {
      suppressWaitlistByToken(db, token, now());
    }
    // Same response whether or not the token matched, so tokens cannot be probed.
    const message = 'You have been unsubscribed from TwoTable waitlist emails.';
    res.setHeader('Cache-Control', 'no-store');
    if (req.accepts(['json', 'html']) === 'html' && !req.is('application/json')) {
      res.status(200).type('html').send(unsubscribePage('Unsubscribed', `<p>${message}</p>`));
      return;
    }
    res.json({ ok: true, message });
  });

  app.post('/api/waitlist/bounce', (req: Request, res: Response) => {
    if (!waitlistWebhookSecret) {
      res.status(503).json({ error: 'Bounce webhook is not configured.' });
      return;
    }
    if (!hasValidWebhookSecret(req)) {
      res.status(401).json({ error: 'Unauthorized.' });
      return;
    }

    const body = bodyOf(req);
    const rawEmails: unknown[] = [];
    if (typeof body.email === 'string') {
      rawEmails.push(body.email);
    }
    if (typeof body.Email === 'string') {
      rawEmails.push(body.Email);
    }
    if (isPlainObject(body.data)) {
      if (Array.isArray(body.data.to)) {
        rawEmails.push(...body.data.to);
      } else if (typeof body.data.email === 'string') {
        rawEmails.push(body.data.email);
      }
    }

    const reason: SuppressionReason =
      body.reason === 'unsubscribe' || body.reason === 'manual' ? body.reason : 'bounce';

    let suppressedCount = 0;
    for (const candidate of rawEmails) {
      const parsed = validateWaitlistEmail(candidate);
      if (parsed.ok) {
        suppressWaitlistByEmail(db, parsed.value, reason, now(), {
          encryptionKey: waitlistEncryptionKey,
        });
        suppressedCount += 1;
      }
    }

    if (suppressedCount === 0) {
      res.status(400).json({ error: 'No valid email address found in bounce payload.' });
      return;
    }

    res.json({ ok: true, suppressedCount });
  });

  app.get('/api/invites', requireMember, (_req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    ensureMemberInvites(db, userId, now());
    res.json({ invites: listInvites(db, userId), invitesLeft: accountView(userId).invitesLeft });
  });

  app.post('/api/invites', requireMember, guardWrites, (_req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const code = createMemberInvite(db, userId, now());
    if (!code) {
      res.status(403).json({ error: 'You have used all your invites.' });
      return;
    }
    res.status(201).json({ code, invitesLeft: accountView(userId).invitesLeft });
  });

  // ---------- self-serve email signup ----------

  const SIGNUP_DISABLED_ERROR =
    'Self-serve signup is temporarily paused. If you have an invite code from a member, you can still redeem it.';

  app.get('/api/auth/signup/status', (_req: Request, res: Response) => {
    res.json({ enabled: isSelfServeEnabled() });
  });

  app.post('/api/auth/signup/start', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!isSelfServeEnabled()) {
        res.status(503).json({ error: SIGNUP_DISABLED_ERROR, code: 'SIGNUP_DISABLED' });
        return;
      }

      const ipVerdict = emailIpLimiter.check(clientIp(req), now());
      if (!ipVerdict.allowed) {
        tooMany(res, ipVerdict.retryAfterSeconds, 'verification emails from this network');
        return;
      }

      const parsedEmail = validateEmail(bodyOf(req).email);
      if (!parsedEmail.ok) {
        res.status(400).json({ error: parsedEmail.error });
        return;
      }

      const emailHash = hashEmail(parsedEmail.value);
      const emailVerdict = emailAddrLimiter.check(emailHash, now());
      if (!emailVerdict.allowed) {
        tooMany(res, emailVerdict.retryAfterSeconds, 'verification emails to this address');
        return;
      }

      if (emailAlreadyRegistered(db, emailHash)) {
        res.status(409).json({ error: 'An account with this email already exists. Sign in with your passkey instead.' });
        return;
      }

      const created = createEmailVerification(db, emailHash, now());
      const relyingParty = relyingPartyFor(req);
      const magicLink = `${relyingParty.origin}/signup?token=${encodeURIComponent(created.magicToken)}`;
      await emailSender.sendVerificationEmail({
        to: parsedEmail.value,
        code: created.code,
        magicLink,
        expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_MS / 60_000),
      });

      res.status(200).json({
        verificationId: created.verificationId,
        expiresInSeconds: Math.floor(VERIFICATION_CODE_TTL_MS / 1000),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/signup/verify-email', guardAuth, (req: Request, res: Response) => {
    if (!isSelfServeEnabled()) {
      res.status(503).json({ error: SIGNUP_DISABLED_ERROR, code: 'SIGNUP_DISABLED' });
      return;
    }

    const body = bodyOf(req);
    const result =
      typeof body.token === 'string' && body.token.trim().length > 0
        ? verifyEmailMagicToken(db, body.token, now())
        : verifyEmailCode(db, body.verificationId, body.code, now());

    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    res.status(200).json({
      signupToken: result.value.signupToken,
      expiresInSeconds: Math.floor(SIGNUP_TOKEN_TTL_MS / 1000),
    });
  });

  // ---------- passkeys: join with an invite or verified email ----------

  app.post('/api/auth/register/options', guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = bodyOf(req);
      const hasInvite = body.inviteCode !== undefined && body.inviteCode !== null && body.inviteCode !== '';
      const hasSignupToken = body.signupToken !== undefined && body.signupToken !== null && body.signupToken !== '';

      if (hasInvite && hasSignupToken) {
        res.status(400).json({ error: 'Provide either an invite code or a verified signup token, not both.' });
        return;
      }

      let inviteCode: string | undefined;
      let signupTokenHash: string | undefined;
      let emailHash: string | undefined;

      if (hasInvite) {
        const normalized = normalizeInviteCode(body.inviteCode);
        if (!normalized || !lookupInvite(db, normalized, now()).valid) {
          res.status(400).json({ error: 'This invite link has already been used or does not exist.' });
          return;
        }
        inviteCode = normalized;
      } else if (hasSignupToken) {
        if (!isSelfServeEnabled()) {
          res.status(503).json({ error: SIGNUP_DISABLED_ERROR, code: 'SIGNUP_DISABLED' });
          return;
        }
        const verified = lookupSignupToken(db, body.signupToken, now());
        if (!verified) {
          res.status(400).json({ error: 'Your email verification has expired. Please verify your email again.' });
          return;
        }
        if (emailAlreadyRegistered(db, verified.emailHash)) {
          res.status(409).json({ error: 'An account with this email already exists. Sign in with your passkey instead.' });
          return;
        }
        signupTokenHash = verified.signupTokenHash;
        emailHash = verified.emailHash;
      } else {
        res.status(400).json({ error: 'An invite code or verified email is required to join.' });
        return;
      }

      const displayName = validateDisplayName(body.displayName);
      if (!displayName.ok) {
        res.status(400).json({ error: displayName.error });
        return;
      }

      // Someone who posted before invites existed keeps their posts.
      const legacyId = validateUserId((res.locals.cookies as Record<string, string>)[LEGACY_COOKIE]);
      const userId =
        legacyId && canClaimLegacyUser(db, legacyId, SEED_AUTHOR_ID) ? legacyId : newUserId();

      const relyingParty = relyingPartyFor(req);
      const ceremony = await passkeys.registrationOptions({
        ...relyingParty,
        userId,
        userName: displayName.value,
      });
      const ceremonyId = startCeremony({
        kind: 'register',
        challenge: ceremony.challenge,
        expiresAt: now() + CEREMONY_TTL_MS,
        relyingParty,
        userId,
        displayName: displayName.value,
        inviteCode,
        signupTokenHash,
        emailHash,
      });
      res.json({ ceremonyId, options: ceremony.options });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/register/verify', guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = bodyOf(req);
      const ceremony = takeCeremony(body.ceremonyId, 'register');
      if (
        !ceremony ||
        !ceremony.userId ||
        !ceremony.displayName ||
        (!ceremony.inviteCode && (!ceremony.signupTokenHash || !ceremony.emailHash))
      ) {
        res.status(400).json({ error: 'That took too long. Please try again.' });
        return;
      }
      const credential = await passkeys.verifyRegistration({
        ...ceremony.relyingParty,
        response: body.response,
        challenge: ceremony.challenge,
      });
      if (!credential) {
        res.status(400).json({ error: 'Your passkey could not be verified. Please try again.' });
        return;
      }
      if (findCredential(db, credential.id)) {
        res.status(409).json({ error: 'That passkey is already registered. Sign in instead.' });
        return;
      }

      if (ceremony.inviteCode) {
        const joined = registerAccount(
          db,
          {
            userId: ceremony.userId,
            displayName: ceremony.displayName,
            inviteCode: ceremony.inviteCode,
            credential,
          },
          now(),
        );
        if (!joined) {
          res.status(409).json({ error: 'This invite link was just used by someone else.' });
          return;
        }
      } else {
        const outcome = registerSelfServeAccount(
          db,
          {
            userId: ceremony.userId,
            displayName: ceremony.displayName,
            emailHash: ceremony.emailHash!,
            signupTokenHash: ceremony.signupTokenHash!,
            credential,
          },
          now(),
        );
        if (outcome === 'email_taken') {
          res.status(409).json({ error: 'An account with this email already exists. Sign in with your passkey instead.' });
          return;
        }
        if (outcome === 'token_used') {
          res.status(409).json({ error: 'Your email verification was already used or expired. Please start again.' });
          return;
        }
      }

      signIn(res, ceremony.userId);
      res.status(201).json(accountView(ceremony.userId));
    } catch (error) {
      next(error);
    }
  });

  // ---------- passkeys: sign in ----------

  app.post('/api/auth/signin/options', guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const relyingParty = relyingPartyFor(req);
      const ceremony = await passkeys.authenticationOptions(relyingParty);
      const ceremonyId = startCeremony({
        kind: 'signin',
        challenge: ceremony.challenge,
        expiresAt: now() + CEREMONY_TTL_MS,
        relyingParty,
      });
      res.json({ ceremonyId, options: ceremony.options });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/signin/verify', guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = bodyOf(req);
      const ceremony = takeCeremony(body.ceremonyId, 'signin');
      if (!ceremony) {
        res.status(400).json({ error: 'That took too long. Please try again.' });
        return;
      }
      const credentialId = credentialIdOf(body.response);
      const stored = credentialId ? findCredential(db, credentialId) : null;
      if (!stored) {
        res.status(401).json({ error: 'This passkey is not registered on TwoTable. Join with your email or an invite code.' });
        return;
      }
      const verified = await passkeys.verifyAuthentication({
        ...ceremony.relyingParty,
        response: body.response,
        challenge: ceremony.challenge,
        credential: stored,
      });
      if (!verified) {
        res.status(401).json({ error: 'Your passkey could not be verified. Please try again.' });
        return;
      }
      recordCredentialUse(db, stored.id, verified.newCounter, now());
      signIn(res, stored.userId);
      res.json(accountView(stored.userId));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/signout', (_req: Request, res: Response) => {
    deleteSession(db, (res.locals.cookies as Record<string, string>)[SESSION_COOKIE]);
    res.setHeader('Set-Cookie', sessionCookie('', 0));
    res.json({ signedIn: false, displayName: null, invitesLeft: 0 } satisfies WallUser);
  });

  // ---------- the wall ----------

  app.get('/api/wall', (req: Request, res: Response) => {
    const before = parseBefore(req.query.before);
    if (!before.ok) {
      res.status(400).json({ error: before.error });
      return;
    }
    const page: WallPage = listWall(db, { before: before.value, limit: parseLimit(req.query.limit) });
    res.json(page);
  });

  app.post('/api/prompts', requireMember, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const currentNow = now();
    maybePromoteAccount(db, userId, currentNow, probationAgeMs);
    const account = getAccount(db, userId);
    if (!account) {
      res.status(401).json({ error: 'Sign in with your passkey or join TwoTable to do that.' });
      return;
    }
    const parsed = validatePost(bodyOf(req), 'prompt');
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (account.trustTier === 'probationary') {
      res.status(403).json({
        error: 'New accounts can answer prompts right away. Asking new questions unlocks after your probationary period.',
      });
      return;
    }
    const prompt: WallPrompt = createPrompt(db, { userId, ...parsed.value }, currentNow);
    res.status(201).json({ prompt });
  });

  app.post('/api/prompts/:id/answers', requireMember, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const currentNow = now();
    maybePromoteAccount(db, userId, currentNow, probationAgeMs);
    const account = getAccount(db, userId);
    if (!account) {
      res.status(401).json({ error: 'Sign in with your passkey or join TwoTable to do that.' });
      return;
    }
    const promptId = validatePromptId(req.params.id);
    if (!promptId.ok) {
      res.status(404).json({ error: 'Prompt not found.' });
      return;
    }
    const parsed = validatePost(bodyOf(req), 'answer');
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (account.trustTier === 'probationary') {
      const recentAnswers = countRecentAnswers(db, userId, currentNow - PROBATIONARY_POST_WINDOW_MS);
      if (recentAnswers >= probationaryDailyAnswerLimit) {
        res.status(429).json({
          error: `New accounts can post up to ${probationaryDailyAnswerLimit} answers per day. Come back tomorrow to write more.`,
        });
        return;
      }
    }
    const answer: WallAnswer | null = createAnswer(
      db,
      { userId, promptId: promptId.value, ...parsed.value },
      currentNow,
    );
    if (!answer) {
      res.status(404).json({ error: 'Prompt not found.' });
      return;
    }
    res.status(201).json({ answer });
  });

  app.post('/api/reports', requireMember, guardWrites, guardReports, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const body = bodyOf(req);
    const itemType = validateItemType(body.itemType);
    if (!itemType.ok) {
      res.status(400).json({ error: itemType.error });
      return;
    }
    const itemId = validateItemId(body.itemId);
    if (!itemId.ok) {
      res.status(400).json({ error: itemId.error });
      return;
    }
    const result: ReportResult | null = reportItem(
      db,
      { userId, itemType: itemType.value, itemId: itemId.value },
      now(),
    );
    if (!result) {
      res.status(404).json({ error: 'Item not found.' });
      return;
    }
    res.json(result);
  });

  app.get('/api/me/posts', requireMember, (_req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const posts: MePosts = listOwnPosts(db, userId);
    res.json(posts);
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = errorStatus(err);
    if (status >= 500) {
      console.error(err);
      res.status(500).json({ error: 'Internal server error.' });
      return;
    }
    const message =
      status === 413 ? 'Request body too large.' : status === 400 ? 'Invalid JSON body.' : 'Request failed.';
    res.status(status).json({ error: message });
  });

  return app;
}
