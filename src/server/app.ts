import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { MePosts, ReportResult, WallAnswer, WallPage, WallPrompt, WallUser } from '../types.ts';
import {
  REAUTH_WINDOW_MS,
  SESSION_TTL_MS,
  addCredential,
  canClaimLegacyUser,
  consumeRecoveryCode,
  createMemberInvite,
  createSession,
  deleteCredential,
  deleteSession,
  ensureMemberInvites,
  findCredential,
  getAccount,
  getRecoveryCodeCounts,
  getSessionInfo,
  inferDeviceLabel,
  listCredentialDescriptors,
  listCredentials,
  listInvites,
  lookupInvite,
  newUserId,
  normalizeInviteCode,
  recordCredentialUse,
  regenerateRecoveryCodes,
  registerAccount,
  renameCredential,
  touchSessionReauth,
  type SessionInfo,
} from './accounts.ts';
import { parseCookies, serializeCookie, type CookieOptions } from './cookies.ts';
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
  validatePasskeyLabel,
  validatePost,
  validatePromptId,
  validateUserId,
} from './validation.ts';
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
  /** Per-IP and per-account cap on signed-out recovery code attempts. */
  recoveryRateLimit?: RateLimitOptions;
  /** Production adds Secure cookies, HSTS, CSP, and trusts one proxy hop (Railway, Render, Fly…). */
  production?: boolean;
  /** WebAuthn implementation; tests pass a fake. */
  passkeys?: PasskeyService;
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
/** Signed-out recovery attempts per IP and per account per 15 minutes. */
export const RECOVERY_LIMIT_MAX = 5;
export const RECOVERY_LIMIT_WINDOW_MS = 15 * 60_000;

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
  kind: 'register' | 'signin' | 'add-passkey' | 'reauth' | 'recovery';
  challenge: string;
  expiresAt: number;
  relyingParty: RelyingParty;
  userId?: string;
  displayName?: string;
  inviteCode?: string;
  label?: string;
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
    recoveryRateLimit,
    production = false,
    passkeys = simpleWebAuthnPasskeys,
  } = options;
  const fixedRelyingParty = parseOrigin(options.origin ?? process.env.APP_ORIGIN);
  const wwwAliasHost = wwwAliasFor(fixedRelyingParty);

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
  const recoveryIpLimiter = new SlidingWindowRateLimiter(
    recoveryRateLimit?.max ?? RECOVERY_LIMIT_MAX,
    recoveryRateLimit?.windowMs ?? RECOVERY_LIMIT_WINDOW_MS,
  );
  const recoveryAccountLimiter = new SlidingWindowRateLimiter(
    recoveryRateLimit?.max ?? RECOVERY_LIMIT_MAX,
    recoveryRateLimit?.windowMs ?? RECOVERY_LIMIT_WINDOW_MS,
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
    const session = getSessionInfo(db, cookies[SESSION_COOKIE], now());
    res.locals.session = session;
    res.locals.userId = session?.userId ?? null;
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
      res.status(401).json({ error: 'Sign in with your passkey to do that. TwoTable is invite-only.' });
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

  const accountView = (userId: unknown): WallUser => {
    const account = typeof userId === 'string' ? getAccount(db, userId) : null;
    if (!account) {
      return { signedIn: false, displayName: null, invitesLeft: 0 };
    }
    return { signedIn: true, displayName: account.displayName, invitesLeft: account.invitesLeft };
  };

  const signIn = (res: Response, userId: string, credentialId: string | null = null): void => {
    const token = createSession(db, userId, now(), credentialId);
    res.setHeader('Set-Cookie', sessionCookie(token, Math.floor(SESSION_TTL_MS / 1000)));
  };

  const sessionOf = (res: Response): SessionInfo | null =>
    (res.locals.session as SessionInfo | null | undefined) ?? null;

  const isSessionRecentlyAuthenticated = (res: Response): boolean => {
    const session = sessionOf(res);
    if (!session) {
      return false;
    }
    return now() - session.reauthenticatedAt <= REAUTH_WINDOW_MS;
  };

  const requireRecentReauth = (res: Response, message: string): boolean => {
    if (isSessionRecentlyAuthenticated(res)) {
      return true;
    }
    res.status(403).json({ error: message, code: 'REAUTH_REQUIRED' });
    return false;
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
    res.json(code ? lookupInvite(db, code) : { valid: false, inviterName: null });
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

  // ---------- passkeys: join with an invite ----------

  app.post('/api/auth/register/options', guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = bodyOf(req);
      const inviteCode = normalizeInviteCode(body.inviteCode);
      if (!inviteCode || !lookupInvite(db, inviteCode).valid) {
        res.status(400).json({ error: 'This invite link has already been used or does not exist.' });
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
      if (!ceremony || !ceremony.userId || !ceremony.displayName || !ceremony.inviteCode) {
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
      const joined = registerAccount(
        db,
        {
          userId: ceremony.userId,
          displayName: ceremony.displayName,
          inviteCode: ceremony.inviteCode,
          credential,
          label: inferDeviceLabel(req.get('user-agent')),
        },
        now(),
      );
      if (!joined) {
        res.status(409).json({ error: 'This invite link was just used by someone else.' });
        return;
      }
      signIn(res, ceremony.userId, credential.id);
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
        res.status(401).json({ error: 'This passkey is not a TwoTable member. You need an invite to join.' });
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
      signIn(res, stored.userId, stored.id);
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

  // ---------- passkeys: recent re-authentication ----------

  app.post('/api/auth/reauth/options', requireMember, guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = String(res.locals.userId);
      const relyingParty = relyingPartyFor(req);
      const allowCredentials = listCredentialDescriptors(db, userId);
      const ceremony = await passkeys.authenticationOptions({ ...relyingParty, allowCredentials });
      const ceremonyId = startCeremony({
        kind: 'reauth',
        challenge: ceremony.challenge,
        expiresAt: now() + CEREMONY_TTL_MS,
        relyingParty,
        userId,
      });
      res.json({ ceremonyId, options: ceremony.options });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/reauth/verify', requireMember, guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = String(res.locals.userId);
      const body = bodyOf(req);
      const ceremony = takeCeremony(body.ceremonyId, 'reauth');
      if (!ceremony || ceremony.userId !== userId) {
        res.status(400).json({ error: 'That took too long. Please try again.' });
        return;
      }
      const credentialId = credentialIdOf(body.response);
      const stored = credentialId ? findCredential(db, credentialId) : null;
      if (!stored || stored.userId !== userId) {
        res.status(401).json({ error: 'Use a passkey that belongs to your account to confirm.' });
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
      const time = now();
      recordCredentialUse(db, stored.id, verified.newCounter, time);
      touchSessionReauth(db, (res.locals.cookies as Record<string, string>)[SESSION_COOKIE], time);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  // ---------- passkeys: multi-passkey management ----------

  app.get('/api/auth/passkeys', requireMember, (_req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const session = sessionOf(res);
    res.json({
      passkeys: listCredentials(db, userId, session?.credentialId ?? null),
      needsReauth: !isSessionRecentlyAuthenticated(res),
    });
  });

  app.post('/api/auth/passkeys/options', requireMember, guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!requireRecentReauth(res, 'Confirm your current passkey before adding a new one.')) {
        return;
      }
      const userId = String(res.locals.userId);
      const account = getAccount(db, userId);
      if (!account) {
        res.status(401).json({ error: 'Sign in with your passkey to do that. TwoTable is invite-only.' });
        return;
      }
      const body = bodyOf(req);
      let label = inferDeviceLabel(req.get('user-agent'));
      if (body.label !== undefined && body.label !== null && String(body.label).trim().length > 0) {
        const parsedLabel = validatePasskeyLabel(body.label);
        if (!parsedLabel.ok) {
          res.status(400).json({ error: parsedLabel.error });
          return;
        }
        label = parsedLabel.value;
      }

      const relyingParty = relyingPartyFor(req);
      const excludeCredentials = listCredentialDescriptors(db, userId);
      const ceremony = await passkeys.registrationOptions({
        ...relyingParty,
        userId,
        userName: account.displayName ?? 'TwoTable member',
        excludeCredentials,
      });
      const ceremonyId = startCeremony({
        kind: 'add-passkey',
        challenge: ceremony.challenge,
        expiresAt: now() + CEREMONY_TTL_MS,
        relyingParty,
        userId,
        label,
      });
      res.json({ ceremonyId, options: ceremony.options });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/passkeys/verify', requireMember, guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = String(res.locals.userId);
      const body = bodyOf(req);
      const ceremony = takeCeremony(body.ceremonyId, 'add-passkey');
      if (!ceremony || ceremony.userId !== userId) {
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
        res.status(409).json({ error: 'That passkey is already registered.' });
        return;
      }
      let label = ceremony.label ?? inferDeviceLabel(req.get('user-agent'));
      if (body.label !== undefined && body.label !== null && String(body.label).trim().length > 0) {
        const parsedLabel = validatePasskeyLabel(body.label);
        if (parsedLabel.ok) {
          label = parsedLabel.value;
        }
      }
      const passkey = addCredential(db, userId, credential, label, now());
      res.status(201).json({ passkey });
    } catch (error) {
      next(error);
    }
  });

  app.patch('/api/auth/passkeys/:id', requireMember, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const credentialId = String(req.params.id ?? '');
    const parsedLabel = validatePasskeyLabel(bodyOf(req).label);
    if (!parsedLabel.ok) {
      res.status(400).json({ error: parsedLabel.error });
      return;
    }
    const updated = renameCredential(
      db,
      userId,
      credentialId,
      parsedLabel.value,
      sessionOf(res)?.credentialId ?? null,
    );
    if (!updated) {
      res.status(404).json({ error: 'Passkey not found.' });
      return;
    }
    res.json({ passkey: updated });
  });

  app.delete('/api/auth/passkeys/:id', requireMember, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const credentialId = String(req.params.id ?? '');
    const result = deleteCredential(db, userId, credentialId);
    if (!result.ok) {
      if (result.reason === 'last_credential') {
        res.status(400).json({
          error: 'You need at least one passkey on your account. Add another passkey before removing this one.',
        });
        return;
      }
      res.status(404).json({ error: 'Passkey not found.' });
      return;
    }
    const signedOutCurrent = sessionOf(res)?.credentialId === credentialId;
    if (signedOutCurrent) {
      res.setHeader('Set-Cookie', sessionCookie('', 0));
    }
    res.json({ deleted: true, signedOutCurrent });
  });

  // ---------- recovery codes (authenticated) ----------

  app.get('/api/auth/recovery-codes/status', requireMember, (_req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const counts = getRecoveryCodeCounts(db, userId);
    res.json({
      ...counts,
      needsReauth: !isSessionRecentlyAuthenticated(res),
    });
  });

  app.post('/api/auth/recovery-codes/regenerate', requireMember, guardAuth, (_req: Request, res: Response) => {
    if (!requireRecentReauth(res, 'Confirm your current passkey before generating new recovery codes.')) {
      return;
    }
    const userId = String(res.locals.userId);
    const generated = regenerateRecoveryCodes(db, userId, now());
    res.status(201).json(generated);
  });

  // ---------- account recovery (signed-out) ----------

  app.post('/api/auth/recovery/options', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const time = now();
      const ipVerdict = recoveryIpLimiter.check(clientIp(req), time);
      if (!ipVerdict.allowed) {
        tooMany(res, ipVerdict.retryAfterSeconds, 'recovery attempts');
        return;
      }
      const body = bodyOf(req);
      const displayName = validateDisplayName(body.displayName);
      if (!displayName.ok) {
        res.status(400).json({ error: 'Enter the name you use on TwoTable and one unused recovery code.' });
        return;
      }
      const accountKey = displayName.value.toLowerCase();
      const accountVerdict = recoveryAccountLimiter.check(accountKey, time);
      if (!accountVerdict.allowed) {
        tooMany(res, accountVerdict.retryAfterSeconds, 'recovery attempts for this account');
        return;
      }
      if (typeof body.recoveryCode !== 'string' || body.recoveryCode.trim().length === 0) {
        res.status(400).json({ error: 'Enter one unused recovery code to continue.' });
        return;
      }

      const consumed = consumeRecoveryCode(db, displayName.value, body.recoveryCode, time);
      if (!consumed) {
        res.status(400).json({
          error: 'That name and recovery code did not match. Check both and try another unused code.',
        });
        return;
      }

      const relyingParty = relyingPartyFor(req);
      const excludeCredentials = listCredentialDescriptors(db, consumed.userId);
      const ceremony = await passkeys.registrationOptions({
        ...relyingParty,
        userId: consumed.userId,
        userName: consumed.displayName,
        excludeCredentials,
      });
      const ceremonyId = startCeremony({
        kind: 'recovery',
        challenge: ceremony.challenge,
        expiresAt: time + CEREMONY_TTL_MS,
        relyingParty,
        userId: consumed.userId,
        label: inferDeviceLabel(req.get('user-agent')),
      });
      res.json({ ceremonyId, options: ceremony.options, remainingCodes: consumed.remaining });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/recovery/verify', guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = bodyOf(req);
      const ceremony = takeCeremony(body.ceremonyId, 'recovery');
      if (!ceremony || !ceremony.userId) {
        res.status(400).json({ error: 'That recovery step expired. Use another unused recovery code to try again.' });
        return;
      }
      const credential = await passkeys.verifyRegistration({
        ...ceremony.relyingParty,
        response: body.response,
        challenge: ceremony.challenge,
      });
      if (!credential) {
        res.status(400).json({ error: 'Your new passkey could not be verified. Please try again.' });
        return;
      }
      if (findCredential(db, credential.id)) {
        res.status(409).json({ error: 'That passkey is already registered. Sign in with it instead.' });
        return;
      }
      let label = ceremony.label ?? inferDeviceLabel(req.get('user-agent'));
      if (body.label !== undefined && body.label !== null && String(body.label).trim().length > 0) {
        const parsedLabel = validatePasskeyLabel(body.label);
        if (parsedLabel.ok) {
          label = parsedLabel.value;
        }
      }
      addCredential(db, ceremony.userId, credential, label, now());
      signIn(res, ceremony.userId, credential.id);
      res.json(accountView(ceremony.userId));
    } catch (error) {
      next(error);
    }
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
    const parsed = validatePost(bodyOf(req), 'prompt');
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const prompt: WallPrompt = createPrompt(db, { userId, ...parsed.value }, now());
    res.status(201).json({ prompt });
  });

  app.post('/api/prompts/:id/answers', requireMember, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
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
    const answer: WallAnswer | null = createAnswer(
      db,
      { userId, promptId: promptId.value, ...parsed.value },
      now(),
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
