import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  JoinResult,
  MePosts,
  ReportResult,
  TrialAdmissionMode,
  WallAnswer,
  WallPage,
  WallPrompt,
  WallUser,
} from '../types.ts';
import {
  SESSION_TTL_MS,
  canClaimLegacyUser,
  createMemberInvite,
  ensureMemberInvites,
  createSession,
  deleteSession,
  findCredential,
  getAccount,
  listInvites,
  lookupInvite,
  newUserId,
  normalizeInviteCode,
  recordCredentialUse,
  registerAccountWithResult,
  userForSession,
} from './accounts.ts';
import {
  TRIAL_COOLDOWN_MS,
  createTrialAnswer,
  hashValue,
  lookupPendingTrialByToken,
  lookupTrialForInvite,
  parseTrialAdmissionMode,
  registerAccountWithTrial,
} from './trialAnswers.ts';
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
  validatePost,
  validatePromptId,
  validateTrialAnswer,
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
  /** Per-IP and per-device cooldown on guest trial answers (defaults to 1 per 24 hours). */
  trialRateLimit?: RateLimitOptions;
  /** Admission mode for guest trial answers: 'instant' (default) or 'review'. */
  trialAdmissionMode?: TrialAdmissionMode;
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
/** Guest trial answers from one IP or device per 24 hours. */
export const TRIAL_LIMIT_MAX = 1;
export const TRIAL_LIMIT_WINDOW_MS = TRIAL_COOLDOWN_MS;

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
  trialAnswerId?: number;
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

export function createApp(options: CreateAppOptions): express.Express {
  const {
    db,
    now = Date.now,
    rateLimit,
    ipRateLimit,
    reportRateLimit,
    authRateLimit,
    trialRateLimit,
    trialAdmissionMode = parseTrialAdmissionMode(process.env.TRIAL_ADMISSION_MODE),
    production = false,
    passkeys = simpleWebAuthnPasskeys,
  } = options;
  const fixedRelyingParty = parseOrigin(options.origin ?? process.env.APP_ORIGIN);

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
  const trialIpLimiter = new SlidingWindowRateLimiter(
    trialRateLimit?.max ?? TRIAL_LIMIT_MAX,
    trialRateLimit?.windowMs ?? TRIAL_LIMIT_WINDOW_MS,
  );
  const trialDeviceLimiter = new SlidingWindowRateLimiter(
    trialRateLimit?.max ?? TRIAL_LIMIT_MAX,
    trialRateLimit?.windowMs ?? TRIAL_LIMIT_WINDOW_MS,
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
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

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
    if (!code) {
      res.json({ valid: false, inviterName: null });
      return;
    }
    const result = lookupInvite(db, code);
    if (result.valid) {
      const trialAnswer = lookupTrialForInvite(db, code);
      if (trialAnswer) {
        res.json({ ...result, trialAnswer });
        return;
      }
    }
    res.json(result);
  });

  // ---------- guest trial answers ----------

  app.get('/api/trial-config', (_req: Request, res: Response) => {
    res.json({ mode: trialAdmissionMode });
  });

  app.post('/api/trial-answers', guardAuth, (req: Request, res: Response) => {
    if (typeof res.locals.userId === 'string') {
      res.status(400).json({ error: 'You are already signed in — answer directly on the wall.' });
      return;
    }

    const body = bodyOf(req);
    const effectiveMode: TrialAdmissionMode =
      trialAdmissionMode === 'review' || body.preferReview === true ? 'review' : 'instant';

    const parsed = validateTrialAnswer(body, { requireEmail: effectiveMode === 'review' });
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const currentTime = now();
    const ip = clientIp(req);
    const ipVerdict = trialIpLimiter.check(ip, currentTime);
    if (!ipVerdict.allowed) {
      res.setHeader('Retry-After', String(ipVerdict.retryAfterSeconds));
      res.status(429).json({
        error: 'You have already submitted a trial answer recently. Please wait before trying again.',
      });
      return;
    }

    const deviceId = parsed.value.deviceId;
    if (deviceId) {
      const deviceVerdict = trialDeviceLimiter.check(deviceId, currentTime);
      if (!deviceVerdict.allowed) {
        res.setHeader('Retry-After', String(deviceVerdict.retryAfterSeconds));
        res.status(429).json({
          error: 'This browser has already submitted a trial answer recently. Please wait before trying again.',
        });
        return;
      }
    }

    const created = createTrialAnswer(
      db,
      {
        promptId: parsed.value.promptId,
        text: parsed.value.text,
        displayName: parsed.value.displayName,
        anonymous: parsed.value.anonymous,
        composeMs: parsed.value.composeMs,
        keystrokes: parsed.value.keystrokes,
        spokenMs: parsed.value.spokenMs,
        spokenChars: parsed.value.spokenChars,
        email: parsed.value.email,
        mode: effectiveMode,
        ipHash: hashValue(ip),
        deviceHash: deviceId ? hashValue(deviceId) : null,
      },
      currentTime,
    );

    if (!created) {
      res.status(404).json({ error: 'Prompt not found.' });
      return;
    }

    res.status(201).json(created);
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

  // ---------- passkeys: join with an invite or a trial answer token ----------

  app.post('/api/auth/register/options', guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = bodyOf(req);
      let inviteCode: string | undefined;
      let trialAnswerId: number | undefined;
      let displayNameValue: string;

      if (typeof body.trialToken === 'string' && body.trialToken.trim().length > 0) {
        const pendingTrial = lookupPendingTrialByToken(db, body.trialToken.trim(), now());
        if (!pendingTrial) {
          res.status(400).json({ error: 'This trial answer session has expired or was already used. Please submit again.' });
          return;
        }
        trialAnswerId = pendingTrial.id;
        if (body.displayName !== undefined) {
          const parsedName = validateDisplayName(body.displayName);
          if (!parsedName.ok) {
            res.status(400).json({ error: parsedName.error });
            return;
          }
          displayNameValue = parsedName.value;
        } else {
          displayNameValue = pendingTrial.displayName;
        }
      } else {
        const normalized = normalizeInviteCode(body.inviteCode);
        if (!normalized || !lookupInvite(db, normalized).valid) {
          res.status(400).json({ error: 'This invite link has already been used or does not exist.' });
          return;
        }
        const displayName = validateDisplayName(body.displayName);
        if (!displayName.ok) {
          res.status(400).json({ error: displayName.error });
          return;
        }
        inviteCode = normalized;
        displayNameValue = displayName.value;
      }

      // Someone who posted before invites existed keeps their posts.
      const legacyId = validateUserId((res.locals.cookies as Record<string, string>)[LEGACY_COOKIE]);
      const userId =
        legacyId && canClaimLegacyUser(db, legacyId, SEED_AUTHOR_ID) ? legacyId : newUserId();

      const relyingParty = relyingPartyFor(req);
      const ceremony = await passkeys.registrationOptions({
        ...relyingParty,
        userId,
        userName: displayNameValue,
      });
      const ceremonyId = startCeremony({
        kind: 'register',
        challenge: ceremony.challenge,
        expiresAt: now() + CEREMONY_TTL_MS,
        relyingParty,
        userId,
        displayName: displayNameValue,
        inviteCode,
        trialAnswerId,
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
        (!ceremony.inviteCode && ceremony.trialAnswerId === undefined)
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

      let publishedAnswer: WallAnswer | undefined;
      let publishedPromptId: number | undefined;

      if (ceremony.trialAnswerId !== undefined) {
        const published = registerAccountWithTrial(
          db,
          {
            userId: ceremony.userId,
            displayName: ceremony.displayName,
            trialAnswerId: ceremony.trialAnswerId,
            credential,
          },
          now(),
        );
        if (!published) {
          res.status(409).json({ error: 'This trial answer session has expired or was already completed.' });
          return;
        }
        publishedAnswer = published.answer;
        publishedPromptId = published.promptId;
      } else {
        const joined = registerAccountWithResult(
          db,
          {
            userId: ceremony.userId,
            displayName: ceremony.displayName,
            inviteCode: ceremony.inviteCode!,
            credential,
          },
          now(),
        );
        if (!joined.ok) {
          res.status(409).json({ error: 'This invite link was just used by someone else.' });
          return;
        }
        publishedAnswer = joined.publishedAnswer;
        publishedPromptId = joined.publishedPromptId;
      }

      signIn(res, ceremony.userId);
      const user = accountView(ceremony.userId);
      const responseBody: JoinResult =
        publishedAnswer && publishedPromptId !== undefined
          ? { ...user, publishedAnswer, publishedPromptId }
          : user;
      res.status(201).json(responseBody);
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
