import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { MePosts, ReportResult, WaitlistResponse, WallAnswer, WallPage, WallPrompt, WallUser, OperatorInfo } from '../types.ts';
import {
  REAUTH_WINDOW_MS,
  SESSION_TTL_MS,
  addCredential,
  canClaimLegacyUser,
  completeRecovery,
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
  verifyRecoveryCode,
  type InviteLookup,
  type SessionInfo,
} from './accounts.ts';
import { READING_VERSION } from '../legal.ts';
import { deleteAccount, exportAccount } from './accountData.ts';
import { AGREEMENT_ERROR, hasBothConsents, needsAgreement, recordAgreement } from './agreement.ts';
import { parseCookies, serializeCookie, type CookieOptions } from './cookies.ts';
import {
  OG_IMAGE_PATH,
  buildInviteMetadata,
  injectHeadMetadata,
  lookupInviteWithTimeout,
  resolvePublicOrigin,
} from './inviteMetadata.ts';
import { credentialIdOf, simpleWebAuthnPasskeys, type PasskeyService, type RelyingParty } from './passkeys.ts';
import {
  SlidingWindowRateLimiter,
  WRITE_RATE_LIMIT_MAX,
  WRITE_RATE_LIMIT_WINDOW_MS,
} from './rateLimit.ts';
import { SEED_AUTHOR_ID } from './seed.ts';
import { getCountry, setCountry, setDisplayName } from './users.ts';
import {
  createTableDraftStore,
  forgetUserDrafts,
  getCurrentTable,
  joinTable,
  leaveQueue,
  reportTablePartner,
  submitAnswer,
  submitDraft,
} from './tables.ts';
import {
  decideRoom,
  getCurrentRoom,
  leaveRoom,
  parseAfter,
  postRoomMessage,
  reportRoomPartner,
} from './rooms.ts';
import { askQuestion, getDrop, giveUpSeat, passTable, reportDropPartner, saveSeat } from './drop.ts';
import { DEFAULT_DROP_SCHEDULE, type DropSchedule } from './dropSchedule.ts';
import { getDailyPrompt } from './dailyPrompt.ts';
import {
  checkGrowth,
  chooseNextQuestion,
  connectMap,
  countNodes,
  findSharedMap,
  forgetLoveMap,
  getLoveMap,
  growLoveMap,
  isReading,
  knownThings,
  growFromWall,
  learnFromWall,
  nodesFromAnswers,
  nodesOf,
  overlapWithShared,
  readAnswers,
  removeLoveNode,
  saveLoveMap,
  setShareLink,
  startReading,
  stopReading,
  TOO_LITTLE_ERROR,
} from './loveMap.ts';
import { WAITING_MS, type Decisions } from './decide.ts';
import { createMapQueue, createMapReader, type MapReader } from './mapReader.ts';
import { learnMeanings, loadMeaning } from './meaning.ts';
import { scoreTable } from './tableScore.ts';
import { createWallOrder } from './wallOrder.ts';
import { flagPost } from './wallReview.ts';
import { MAX_NODES } from '../lovemap/nodeExtractor.ts';
import { GROW_NODES, MIN_MAP_NODES } from '../lovemap/questions.ts';
import { createIpCountryLookup, type IpCountryLookup } from './ipCountry.ts';
import { isUriError, sendInvalidUrlResponse, validateRawUrl } from './uriErrors.ts';
import {
  isPlainObject,
  parseBefore,
  parseCursor,
  parseLimit,
  parseSort,
  validateDisplayName,
  validateCountry,
  validateItemId,
  validateItemType,
  validatePasskeyLabel,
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
import {
  createAnswer,
  createPrompt,
  deleteOwnAnswer,
  deleteOwnPrompt,
  getPromptById,
  listOwnPosts,
  listWall,
  reportItem,
} from './wall.ts';

export const SESSION_COOKIE = 'tt_session';
/** The pre-launch cookie identity. Only read, so its posts can move to a new passkey account. */
const LEGACY_COOKIE = 'wall_uid';
const JSON_BODY_LIMIT = '32kb';
const CEREMONY_TTL_MS = 5 * 60_000;
const MAX_PENDING_CEREMONIES = 5_000;

export interface RateLimitOptions {
  max?: number;
  windowMs?: number;
  maxEntries?: number;
}

export interface CreateAppOptions {
  /** When the nightly drop happens (spec 009). */
  dropSchedule?: DropSchedule;
  /** Decision models for the parts that are switched on (spec 010). None: today's rules do everything. */
  decisions?: Partial<Decisions>;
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
  /**
   * The site's public origin, e.g. https://twotable.app. Passkeys are bound to it. Defaults to
   * APP_ORIGIN, then to the origin of each request (fine for localhost and single-domain hosts).
   */
  origin?: string;
  /** Public base URL used for Open Graph, Twitter Card, and canonical metadata URLs. */
  publicOrigin?: string;
  /** Optional custom invite lookup for /join/:code metadata (defaults to lookupInvite on db). */
  inviteLookup?: (code: string) => InviteLookup | Promise<InviteLookup>;
  /** Timeout budget in ms for /join/:code metadata lookup (defaults to 100 ms). */
  inviteLookupTimeoutMs?: number;
  /** Loader returning the HTML shell for server-rendered /join/:code metadata responses. */
  indexHtml?: (req: Request) => string | Promise<string>;
  /** Absolute path to the 1200x630 PNG social card served at /og-invite.png. */
  ogImagePath?: string;
  /**
   * IP → ISO country, used only to pre-fill the Table for two country picker.
   * Defaults to the on-server dataset; tests inject a stub. Never stored or logged.
   */
  countryForIp?: IpCountryLookup;
  /** Who runs the site, shown on /privacy and /terms. Default OPERATOR_NAME / PRIVACY_CONTACT_EMAIL. */
  operator?: { name?: string; contactEmail?: string };
}

/** Writes from one network per minute. Generous, because families and offices share an IP. */
export const IP_WRITE_LIMIT_MAX = 40;
/**
 * Table drafts per person per minute. Drafts feed the live compatibility meter and are
 * already de-duplicated to one per TABLE_DRAFT_INTERVAL_MS, so they must not spend the
 * 10-per-minute posting budget (which froze the meter and could block Submit answer).
 */
export const DRAFT_RATE_LIMIT_MAX = 120;
/** Overlap links are open to anyone, so they are limited per network. */
export const OVERLAP_LIMIT_MAX = 20;
/** Reports from one network per hour. */
export const IP_REPORT_LIMIT_MAX = 15;
export const IP_REPORT_LIMIT_WINDOW_MS = 60 * 60_000;
/** Sign-in / sign-up / invite lookups from one network per 10 minutes. */
export const AUTH_LIMIT_MAX = 30;
export const AUTH_LIMIT_WINDOW_MS = 10 * 60_000;
/** Signed-out recovery attempts per IP and per account per 15 minutes. */
export const RECOVERY_LIMIT_MAX = 5;
export const RECOVERY_LIMIT_WINDOW_MS = 15 * 60_000;
/** Waitlist submissions from one network per 15 minutes. */
export const WAITLIST_LIMIT_MAX = 5;
export const WAITLIST_LIMIT_WINDOW_MS = 15 * 60_000;

const WAITLIST_CONFIRMATION_MESSAGE =
  'You’re on the waitlist. We’ll email you a single-use invite link when a seat opens.';

/**
 * The voice engine (WebAssembly) is served from our own origin and runs in a worker, which
 * fetches the voice model from Hugging Face. The policy allows Hugging Face fetches, wasm
 * compilation, and blob scripts (small audio worklets may be wrapped in a blob URL). Still no
 * inline script.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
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

interface MeView extends WallUser {
  country: string | null;
}

interface PendingCeremony {
  kind: 'register' | 'signin' | 'add-passkey' | 'reauth' | 'recovery';
  challenge: string;
  expiresAt: number;
  relyingParty: RelyingParty;
  userId?: string;
  displayName?: string;
  inviteCode?: string;
  recoveryCodeId?: number;
  label?: string;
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
  const countryForIp = options.countryForIp ?? createIpCountryLookup();
  const {
    db,
    now = Date.now,
    rateLimit,
    ipRateLimit,
    reportRateLimit,
    authRateLimit,
    recoveryRateLimit,
    waitlistRateLimit,
    waitlistEncryptionKey = process.env.WAITLIST_ENCRYPTION_KEY,
    waitlistWebhookSecret = process.env.WAITLIST_WEBHOOK_SECRET,
    production = false,
    passkeys = simpleWebAuthnPasskeys,
    dropSchedule = DEFAULT_DROP_SCHEDULE,
    decisions: { learning = null, wallReview = null, tableScore = null } = {},
  } = options;
  const mapReader = learning && createMapReader(learning);
  /** Gives a model a moment while someone waits. True when it finished; otherwise it goes on by itself, for next time. */
  const withinWait = async (what: string, work: Promise<unknown>): Promise<boolean> => {
    const done = work.then(() => true, (error: unknown) => {
      console.warn(`[decisions] ${what} without a model: ${error instanceof Error ? error.name : 'unknown'}`);
      return false;
    });
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), WAITING_MS);
    });
    return Promise.race([done, late]).finally(() => clearTimeout(timer));
  };

  /** Express 4 does not catch a rejected handler by itself. */
  const settled =
    (run: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction): void => {
      run(req, res).catch(next);
    };

  const operator = {
    name: (options.operator?.name ?? process.env.OPERATOR_NAME ?? '').trim() || null,
    contactEmail: (options.operator?.contactEmail ?? process.env.PRIVACY_CONTACT_EMAIL ?? '').trim() || null,
  };
  const fixedRelyingParty = parseOrigin(options.origin ?? process.env.APP_ORIGIN);
  const wwwAliasHost = wwwAliasFor(fixedRelyingParty);

  const limiter = new SlidingWindowRateLimiter(
    rateLimit?.max ?? WRITE_RATE_LIMIT_MAX,
    rateLimit?.windowMs ?? WRITE_RATE_LIMIT_WINDOW_MS,
    rateLimit?.maxEntries,
  );
  const overlapLimiter = new SlidingWindowRateLimiter(OVERLAP_LIMIT_MAX, WRITE_RATE_LIMIT_WINDOW_MS);
  const draftLimiter = new SlidingWindowRateLimiter(DRAFT_RATE_LIMIT_MAX, WRITE_RATE_LIMIT_WINDOW_MS);
  const ipLimiter = new SlidingWindowRateLimiter(
    ipRateLimit?.max ?? IP_WRITE_LIMIT_MAX,
    ipRateLimit?.windowMs ?? WRITE_RATE_LIMIT_WINDOW_MS,
    ipRateLimit?.maxEntries,
  );
  const reportLimiter = new SlidingWindowRateLimiter(
    reportRateLimit?.max ?? IP_REPORT_LIMIT_MAX,
    reportRateLimit?.windowMs ?? IP_REPORT_LIMIT_WINDOW_MS,
    reportRateLimit?.maxEntries,
  );
  const authLimiter = new SlidingWindowRateLimiter(
    authRateLimit?.max ?? AUTH_LIMIT_MAX,
    authRateLimit?.windowMs ?? AUTH_LIMIT_WINDOW_MS,
    authRateLimit?.maxEntries,
  );
  const waitlistLimiter = new SlidingWindowRateLimiter(
    waitlistRateLimit?.max ?? WAITLIST_LIMIT_MAX,
    waitlistRateLimit?.windowMs ?? WAITLIST_LIMIT_WINDOW_MS,
    waitlistRateLimit?.maxEntries,
  );
  const recoveryIpLimiter = new SlidingWindowRateLimiter(
    recoveryRateLimit?.max ?? RECOVERY_LIMIT_MAX,
    recoveryRateLimit?.windowMs ?? RECOVERY_LIMIT_WINDOW_MS,
    recoveryRateLimit?.maxEntries,
  );
  const recoveryAccountLimiter = new SlidingWindowRateLimiter(
    recoveryRateLimit?.max ?? RECOVERY_LIMIT_MAX,
    recoveryRateLimit?.windowMs ?? RECOVERY_LIMIT_WINDOW_MS,
    recoveryRateLimit?.maxEntries,
  );

  const ceremonies = new Map<string, PendingCeremony>();
  const mapQueue = createMapQueue();
  const reviewQueue = createMapQueue();
  const wallOrder = learning && createWallOrder(db, learning);
  const tableDrafts = createTableDraftStore();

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

  /** Reads an active ceremony without removing it so failed verification can retry until expiry. */
  const peekCeremony = (raw: unknown, kind: PendingCeremony['kind']): PendingCeremony | null => {
    if (typeof raw !== 'string') {
      return null;
    }
    const ceremony = ceremonies.get(raw);
    if (!ceremony || ceremony.kind !== kind) {
      return null;
    }
    if (ceremony.expiresAt <= now()) {
      ceremonies.delete(raw);
      return null;
    }
    return ceremony;
  };

  const app = express();
  // Tests wait on this; nothing else does.
  app.locals.mapIdle = mapQueue.idle;
  app.locals.reviewIdle = reviewQueue.idle;
  app.disable('x-powered-by');
  app.set('etag', false);
  // Gzip everything compressible, including the speech engine.
  app.use(compression());
  if (production) {
    // TRUST_PROXY=0 when the server faces the internet directly; otherwise trust one hop.
    const hops = Number(process.env.TRUST_PROXY ?? 1);
    app.set('trust proxy', Number.isFinite(hops) ? hops : 1);
  }

  app.use((_req: Request, res: Response, next: NextFunction) => {
    // Voice engine threads need cross-origin isolation; `credentialless` keeps Hugging Face
    // working, and Safari ignores it so iOS stays single-threaded on purpose.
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

  app.use(validateRawUrl);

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

  // Dynamic API responses depend on session state and must never be cached by browsers or proxies.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.vary('Cookie');
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
    next();
  });

  app.use('/api', express.json({ limit: JSON_BODY_LIMIT }));

  app.get('/api/health', (_req: Request, res: Response) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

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

  /** Posting, tables, rooms and invites wait for the 18+ and terms ticks. Leaving and reporting never do. */
  const requireAgreement = (_req: Request, res: Response, next: NextFunction): void => {
    if (needsAgreement(db, String(res.locals.userId))) {
      res.status(403).json({ error: AGREEMENT_ERROR, code: 'AGREEMENT_REQUIRED' });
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

  const guardDrafts = (_req: Request, res: Response, next: NextFunction): void => {
    const verdict = draftLimiter.check(String(res.locals.userId), now());
    if (!verdict.allowed) {
      tooMany(res, verdict.retryAfterSeconds, 'drafts');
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
    const account = typeof userId === 'string' ? getAccount(db, userId) : null;
    if (!account) {
      return { signedIn: false, displayName: null, invitesLeft: 0 };
    }
    return {
      signedIn: true,
      displayName: account.displayName,
      invitesLeft: account.invitesLeft,
      needsAgreement: needsAgreement(db, account.id),
      ...(learning && isReading(db, account.id) ? { suggestions: true } : {}),
    };
  };

  const meView = (userId: unknown): MeView => {
    const base = accountView(userId);
    if (!base.signedIn) {
      return { ...base, country: null };
    }
    return {
      ...base,
      country: typeof userId === 'string' ? getCountry(db, userId) : null,
    };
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
  // ---------- identity ----------

  app.get('/api/me', (_req: Request, res: Response) => {
    res.json(meView(res.locals.userId));
  });

  app.post('/api/me', requireMember, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const body = bodyOf(req);
    const hasDisplayName = Object.prototype.hasOwnProperty.call(body, 'displayName');
    const hasCountry = Object.prototype.hasOwnProperty.call(body, 'country');
    if (!hasDisplayName && !hasCountry) {
      res.status(400).json({ error: 'Provide a display name or country.' });
      return;
    }

    let displayName: string | null = null;
    if (hasDisplayName) {
      const parsedName = validateDisplayName(body.displayName);
      if (!parsedName.ok) {
        res.status(400).json({ error: parsedName.error });
        return;
      }
      displayName = parsedName.value;
    }

    let country: string | null = null;
    if (hasCountry) {
      const parsedCountry = validateCountry(body.country);
      if (!parsedCountry.ok) {
        res.status(400).json({ error: parsedCountry.error });
        return;
      }
      country = parsedCountry.value;
    }

    if (hasDisplayName && displayName !== null) {
      setDisplayName(db, userId, displayName, now());
    }
    if (hasCountry) {
      setCountry(db, userId, country);
      if (country === null) {
        leaveQueue(db, userId, now());
      }
    }
    res.json(meView(userId));
  });

  // ---------- terms, privacy and your data (spec 008) ----------

  app.get('/api/legal', (_req: Request, res: Response) => {
    res.json({ ...operator, mapReading: mapReader !== null } satisfies OperatorInfo);
  });

  app.post('/api/me/agreement', requireMember, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    if (!hasBothConsents(bodyOf(req))) {
      res.status(400).json({ error: AGREEMENT_ERROR });
      return;
    }
    recordAgreement(db, userId, now());
    res.json(meView(userId));
  });

  app.get('/api/me/export', requireMember, guardAuth, (_req: Request, res: Response) => {
    if (!requireRecentReauth(res, 'Confirm your passkey to download your data.')) {
      return;
    }
    const data = exportAccount(db, String(res.locals.userId), now(), { encryptionKey: waitlistEncryptionKey });
    if (!data) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json(data);
  });

  app.delete('/api/me', requireMember, guardAuth, (_req: Request, res: Response) => {
    if (!requireRecentReauth(res, 'Confirm your passkey to delete your account.')) {
      return;
    }
    const userId = String(res.locals.userId);
    deleteAccount(db, userId, now());
    wallOrder?.forget();
    forgetUserDrafts(tableDrafts, userId);
    res.setHeader('Set-Cookie', sessionCookie('', 0));
    res.json({ deleted: true });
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

  app.post('/api/invites', requireMember, requireAgreement, guardWrites, (_req: Request, res: Response) => {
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
      if (!inviteCode || !lookupInvite(db, inviteCode, now()).valid) {
        res.status(400).json({ error: 'This invite link has already been used or does not exist.' });
        return;
      }
      const displayName = validateDisplayName(body.displayName);
      if (!displayName.ok) {
        res.status(400).json({ error: displayName.error });
        return;
      }
      // Checked before the passkey prompt. A ceremony only exists once both are ticked, so
      // finishing one is proof of agreement.
      if (!hasBothConsents(body)) {
        res.status(400).json({ error: AGREEMENT_ERROR });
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
          agreed: true,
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

  app.delete('/api/auth/passkeys/:id', requireMember, guardAuth, (req: Request, res: Response) => {
    if (!requireRecentReauth(res, 'Confirm your current passkey before removing a passkey.')) {
      return;
    }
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

      const verified = await verifyRecoveryCode(db, displayName.value, body.recoveryCode);
      if (!verified) {
        res.status(400).json({
          error: 'That name and recovery code did not match. Check both and try another unused code.',
        });
        return;
      }

      const relyingParty = relyingPartyFor(req);
      const excludeCredentials = listCredentialDescriptors(db, verified.userId);
      const ceremony = await passkeys.registrationOptions({
        ...relyingParty,
        userId: verified.userId,
        userName: verified.displayName,
        excludeCredentials,
      });
      const ceremonyId = startCeremony({
        kind: 'recovery',
        challenge: ceremony.challenge,
        expiresAt: now() + CEREMONY_TTL_MS,
        relyingParty,
        userId: verified.userId,
        recoveryCodeId: verified.recoveryCodeId,
        label: inferDeviceLabel(req.get('user-agent')),
      });
      res.json({ ceremonyId, options: ceremony.options, remainingCodes: verified.remainingAfterUse });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/recovery/verify', guardAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = bodyOf(req);
      const ceremonyId = typeof body.ceremonyId === 'string' ? body.ceremonyId : null;
      const ceremony = peekCeremony(ceremonyId, 'recovery');
      if (!ceremony || !ceremony.userId || ceremony.recoveryCodeId === undefined) {
        res.status(400).json({
          error: 'That recovery step expired. Start over with your recovery code to try again.',
          code: 'CEREMONY_EXPIRED',
        });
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
      if (ceremonyId) {
        ceremonies.delete(ceremonyId);
      }
      let label = ceremony.label ?? inferDeviceLabel(req.get('user-agent'));
      if (body.label !== undefined && body.label !== null && String(body.label).trim().length > 0) {
        const parsedLabel = validatePasskeyLabel(body.label);
        if (parsedLabel.ok) {
          label = parsedLabel.value;
        }
      }
      const completed = completeRecovery(
        db,
        {
          userId: ceremony.userId,
          recoveryCodeId: ceremony.recoveryCodeId,
          credential,
          label,
        },
        now(),
      );
      if (!completed.ok) {
        if (completed.reason === 'credential_exists') {
          res.status(409).json({ error: 'That passkey is already registered. Sign in with it instead.' });
          return;
        }
        if (completed.reason === 'banned') {
          res.status(403).json({ error: 'This account is no longer active.' });
          return;
        }
        res.status(409).json({
          error: 'That recovery code was already used. Start over with another unused recovery code.',
        });
        return;
      }
      signIn(res, ceremony.userId, credential.id);
      res.json(accountView(ceremony.userId));
    } catch (error) {
      next(error);
    }
  });

  // ---------- the wall ----------

  /** The post is already saved, so trouble with the map must not make it look as if it failed. */
  const growMap = (kind: 'answer' | 'prompt', id: number, userId: string): void => {
    const byWords = (): void => {
      try {
        growFromWall(db, kind, id);
      } catch (error) {
        console.error(`Could not add a wall post to a map: ${error instanceof Error ? error.message : 'unknown'}`);
      }
    };
    if (mapReader && isReading(db, userId)) {
      mapQueue.add(() => learnFromWall(db, mapReader, kind, id, now), byWords);
      // On its own, so trouble here cannot add the same post twice.
      mapQueue.add(() => chooseNextQuestion(db, mapReader, userId));
    } else {
      byWords();
    }
  };

  /** Leaves a note for the moderator when a post looks harmful. The writer sees no difference. */
  const review = (kind: 'answer' | 'prompt', id: number): void => {
    if (wallReview) reviewQueue.add(() => flagPost(db, wallReview, kind, id, now));
  };

  app.get('/api/wall', (req: Request, res: Response) => {
    const sort = parseSort(req.query.sort);
    if (!sort.ok) {
      res.status(400).json({ error: sort.error });
      return;
    }
    const cursor = parseCursor(req.query.cursor);
    if (!cursor.ok) {
      res.status(400).json({ error: cursor.error });
      return;
    }
    const before = parseBefore(req.query.before);
    if (!before.ok) {
      res.status(400).json({ error: before.error });
      return;
    }
    const page: WallPage = listWall(db, {
      sort: sort.value,
      cursor: cursor.value,
      before: before.value,
      limit: parseLimit(req.query.limit),
    });
    if (!cursor.value && !before.value) page.daily = getDailyPrompt(db, now(), dropSchedule.timeZone);
    res.json(page);
  });

  /** Only for members who said yes. Empty when nothing fits, or the model is slow or down: the wall itself never changes. */
  app.get('/api/wall/suggested', requireMember, settled(async (_req, res) => {
    const userId = String(res.locals.userId);
    if (!wallOrder || !isReading(db, userId)) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    await withinWait('wall order', wallOrder.learn(userId));
    const prompts = wallOrder.suggest(userId).flatMap((id) => getPromptById(db, id) ?? []);
    res.json({ prompts });
  }));

  app.get('/api/prompts/:id', (req: Request, res: Response) => {
    const promptId = validatePromptId(req.params.id);
    if (!promptId.ok) {
      res.status(404).json({ error: 'Prompt not found.' });
      return;
    }
    const prompt: WallPrompt | null = getPromptById(db, promptId.value);
    if (!prompt) {
      res.status(404).json({ error: 'Prompt not found.' });
      return;
    }
    res.json({ prompt });
  });

  app.post('/api/prompts', requireMember, requireAgreement, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const parsed = validatePost(bodyOf(req), 'prompt');
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const prompt: WallPrompt = createPrompt(db, { userId, ...parsed.value }, now());
    growMap('prompt', prompt.id, userId);
    review('prompt', prompt.id);
    res.status(201).json({ prompt });
  });

  app.post('/api/prompts/:id/answers', requireMember, requireAgreement, guardWrites, (req: Request, res: Response) => {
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
    growMap('answer', answer.id, userId);
    review('answer', answer.id);
    res.status(201).json({ answer });
  });

  // Members can delete only their own posts. Someone else's id answers 404, same as a missing
  // one, so the routes never confirm who wrote what (anonymous posts stay anonymous).
  app.delete('/api/prompts/:id', requireMember, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const promptId = validatePromptId(req.params.id);
    const result = promptId.ok ? deleteOwnPrompt(db, userId, promptId.value) : null;
    if (!result) {
      res.status(404).json({ error: 'Prompt not found.' });
      return;
    }
    res.json({ deleted: true, answersRemoved: result.answersRemoved });
  });

  app.delete('/api/answers/:id', requireMember, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const answerId = validateItemId(req.params.id);
    if (!answerId.ok || !deleteOwnAnswer(db, userId, answerId.value)) {
      res.status(404).json({ error: 'Answer not found.' });
      return;
    }
    res.json({ deleted: true });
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

  // A suggestion for the country picker, from the request's IP. Nothing is saved until the member confirms.
  app.get('/api/me/country-guess', requireMember, (req: Request, res: Response) => {
    res.json({ country: countryForIp(req.ip ?? req.socket.remoteAddress) });
  });

  app.get('/api/me/posts', requireMember, (_req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const posts: MePosts = listOwnPosts(db, userId);
    res.json(posts);
  });

  // ---------- table for two ----------

  app.post('/api/tables/join', requireMember, requireAgreement, guardWrites, (_req: Request, res: Response) => {
    const result = joinTable(db, String(res.locals.userId), now(), tableDrafts);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (result.status === 'seated') {
      res.json({ status: 'seated', table: result.table });
      return;
    }
    res.json({ status: 'waiting' });
  });

  app.delete('/api/tables/queue', requireMember, guardWrites, (_req: Request, res: Response) => {
    res.json(leaveQueue(db, String(res.locals.userId), now()));
  });

  app.get('/api/tables/current', requireMember, (_req: Request, res: Response) => {
    res.json(getCurrentTable(db, String(res.locals.userId), now(), tableDrafts));
  });

  app.post('/api/tables/:id/draft', requireMember, requireAgreement, guardDrafts, (req: Request, res: Response) => {
    const body = bodyOf(req);
    const result = submitDraft(
      db,
      tableDrafts,
      { userId: String(res.locals.userId), tableId: String(req.params.id ?? ''), text: body.text },
      now(),
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ meter: result.meter });
  });

  app.post('/api/tables/:id/answer', requireMember, requireAgreement, guardWrites, settled(async (req, res) => {
    const raw = bodyOf(req);
    const parsed = validatePost(
      { ...raw, text: raw.body !== undefined ? raw.body : raw.text },
      'answer',
    );
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const result = submitAnswer(
      db,
      { userId: String(res.locals.userId), tableId: String(req.params.id ?? ''), ...parsed.value },
      now(),
      tableDrafts,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (tableScore && result.table.revealed) {
      await withinWait('table score', scoreTable(db, tableScore, result.table.id));
      const again = getCurrentTable(db, String(res.locals.userId), now(), tableDrafts);
      if (again.status === 'seated' && again.table.id === result.table.id) result.table.meter = again.table.meter;
    }
    res.json({ table: result.table });
  }));

  app.post(
    '/api/tables/:id/report',
    requireMember,
    guardWrites,
    guardReports,
    (req: Request, res: Response) => {
      const result = reportTablePartner(
        db,
        { userId: String(res.locals.userId), tableId: String(req.params.id ?? '') },
        now(),
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ reported: true });
    },
  );

  // ---------- rooms after a table (spec 007) ----------

  app.post('/api/tables/:id/room', requireMember, requireAgreement, guardWrites, (req: Request, res: Response) => {
    const result = decideRoom(
      db,
      {
        userId: String(res.locals.userId),
        tableId: String(req.params.id ?? ''),
        decision: bodyOf(req).decision,
      },
      now(),
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ invite: result.invite });
  });

  app.get('/api/rooms/current', requireMember, (req: Request, res: Response) => {
    res.json(getCurrentRoom(db, String(res.locals.userId), now(), parseAfter(req.query.after)));
  });

  app.post('/api/rooms/:id/messages', requireMember, requireAgreement, guardWrites, (req: Request, res: Response) => {
    const raw = bodyOf(req);
    const parsed = validatePost(
      { ...raw, text: raw.body !== undefined ? raw.body : raw.text },
      'message',
    );
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const result = postRoomMessage(
      db,
      { userId: String(res.locals.userId), roomId: String(req.params.id ?? ''), ...parsed.value },
      now(),
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ message: result.message });
  });

  app.post('/api/rooms/:id/leave', requireMember, guardWrites, (req: Request, res: Response) => {
    const result = leaveRoom(
      db,
      {
        userId: String(res.locals.userId),
        roomId: String(req.params.id ?? ''),
        block: bodyOf(req).block,
      },
      now(),
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ left: true });
  });

  app.post(
    '/api/rooms/:id/report',
    requireMember,
    guardWrites,
    guardReports,
    (req: Request, res: Response) => {
      const result = reportRoomPartner(
        db,
        { userId: String(res.locals.userId), roomId: String(req.params.id ?? '') },
        now(),
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ reported: true });
    },
  );

  // ---------- the Identity Map and the nightly drop (spec 009) ----------

  const currentMap = (userId: string) => getLoveMap(db, userId, now(), dropSchedule.timeZone);

  app.get('/api/love-map', requireMember, (_req: Request, res: Response) => {
    res.json({ map: currentMap(String(res.locals.userId)), canRead: mapReader !== null });
  });

  /** The reader's result, or null when it is off, slow or down. The word list takes over then. */
  const tryReading = async <T>(on: boolean, read: (reader: MapReader) => Promise<T>): Promise<T | null> => {
    if (!on || !mapReader) return null;
    try {
      return await read(mapReader);
    } catch (error) {
      console.warn(`[map-reader] using the word list: ${error instanceof Error ? error.name : 'unknown'}`);
      return null;
    }
  };

  // The first opt-in can be in flight before there is a map row to update.
  // Only the latest save may finish, and opting out or deleting the map cancels it.
  const pendingMapSaves = new Map<string, Promise<unknown>>();

  app.post('/api/love-map', requireMember, requireAgreement, guardWrites, settled(async (req, res) => {
    const userId = String(res.locals.userId);
    const answers = readAnswers(req.body);
    const byWordList = nodesFromAnswers(req.body);
    if (!answers.ok) {
      res.status(400).json({ error: answers.error });
      return;
    }
    // Someone's first map comes with their yes, if they gave one. After that only the switch on the map page counts.
    const saysYes = mapReader !== null && countNodes(db, userId) === 0 && bodyOf(req).readingVersion === READING_VERSION;
    const mayRead = (): boolean => saysYes || isReading(db, userId);
    const pending = tryReading(mayRead(), (reader) => reader.pick(answers.value, MAX_NODES));
    pendingMapSaves.set(userId, pending);
    const found = await pending;
    if (pendingMapSaves.get(userId) !== pending) {
      res.status(409).json({ error: 'Your map or reading choice changed. Reload the page before saving again.' });
      return;
    }
    pendingMapSaves.delete(userId);
    if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL').get(userId)) {
      res.status(401).json({ error: 'This account was deleted.' });
      return;
    }
    const picked = mayRead() ? found : null;
    const nodes = picked && picked.length >= MIN_MAP_NODES ? picked : byWordList.ok ? byWordList.value : null;
    if (!nodes) {
      res.status(400).json({ error: TOO_LITTLE_ERROR });
      return;
    }
    saveLoveMap(db, userId, nodes, now(), answers.value.map((answer) => answer.question));
    if (saysYes) startReading(db, userId, now());
    if (mapReader && isReading(db, userId)) {
      mapQueue.add(async () => {
        await connectMap(db, mapReader, userId);
        await chooseNextQuestion(db, mapReader, userId);
      });
    }
    res.json({ map: currentMap(userId) });
  }));

  app.post('/api/love-map/grow', requireMember, requireAgreement, guardWrites, settled(async (req, res) => {
    const userId = String(res.locals.userId);
    const check = checkGrowth(db, userId, req.body, now());
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }
    // Asked again before each step, because the member may turn it off in between.
    const picked = await tryReading(isReading(db, userId), (reader) => reader.pick([check.answer], GROW_NODES));
    const placed = picked && await tryReading(isReading(db, userId), (reader) => reader.place(picked, knownThings(db, userId), true));
    const result = growLoveMap(db, userId, req.body, now(), (isReading(db, userId) && placed) || []);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (mapReader) mapQueue.add(() => chooseNextQuestion(db, mapReader, userId));
    res.json({ map: currentMap(userId), added: result.added, returned: result.returned });
  }));

  /** The page says which wording it showed, so a page left open from before a change cannot say yes to the new one. */
  app.post('/api/love-map/reading', requireMember, requireAgreement, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    if (!mapReader || bodyOf(req).readingVersion !== READING_VERSION) {
      res.status(409).json({ error: 'This choice has changed. Reload the page and read it again.' });
      return;
    }
    startReading(db, userId, now());
    res.json({ map: currentMap(userId) });
  });

  // Saying no always works: before the terms are agreed to again, and while the feature is switched off.
  app.delete('/api/love-map/reading', requireMember, (_req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    pendingMapSaves.delete(userId);
    stopReading(db, userId);
    wallOrder?.forget();
    res.json({ map: currentMap(userId) });
  });

  app.delete('/api/love-map', requireMember, guardWrites, (_req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    pendingMapSaves.delete(userId);
    forgetLoveMap(db, userId);
    wallOrder?.forget();
    res.json({ map: null });
  });

  app.delete('/api/love-map/nodes/:id', requireMember, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    const nodeId = validateItemId(req.params.id);
    const result = nodeId.ok ? removeLoveNode(db, userId, nodeId.value) : 'missing';
    if (result === 'missing') {
      res.status(404).json({ error: 'That isn’t on your map.' });
      return;
    }
    if (result === 'too-few') {
      res.status(409).json({ error: 'A map needs at least 3 things. Make a new one, or delete it.' });
      return;
    }
    res.json({ map: currentMap(userId) });
  });

  app.post('/api/love-map/link', requireMember, requireAgreement, guardWrites, (req: Request, res: Response) => {
    const userId = String(res.locals.userId);
    setShareLink(db, userId, bodyOf(req).on === true);
    res.json({ map: currentMap(userId) });
  });

  const guardOverlap = (req: Request, res: Response, next: NextFunction): void => {
    const verdict = overlapLimiter.check(clientIp(req), now());
    if (!verdict.allowed) {
      tooMany(res, verdict.retryAfterSeconds, 'tries');
      return;
    }
    next();
  };

  app.get('/api/overlap/:token', guardOverlap, (req: Request, res: Response) => {
    const shared = findSharedMap(db, req.params.token);
    if (!shared) {
      res.status(404).json({ error: 'This link isn’t active any more.' });
      return;
    }
    const userId = res.locals.userId;
    const own = shared.userId === userId;
    res.json({ name: shared.name, own, hasMap: typeof userId === 'string' && !own && countNodes(db, userId) > 0 });
  });

  // Open to visitors without an account. Their answers are used for this reply and not stored.
  app.post('/api/overlap/:token', guardOverlap, settled(async (req, res) => {
    const shared = findSharedMap(db, req.params.token);
    if (!shared) {
      res.status(404).json({ error: 'This link isn’t active any more.' });
      return;
    }
    const userId = res.locals.userId;
    if (bodyOf(req).useMyMap === true && typeof userId === 'string') {
      if (learning) await withinWait('overlap', learnMeanings(db, learning, [shared.userId, userId]));
      // The link may have been turned off, or the map deleted, while we waited.
      if (!findSharedMap(db, req.params.token)) {
        res.status(404).json({ error: 'This link isn’t active any more.' });
        return;
      }
      res.json(overlapWithShared(db, shared.userId, nodesOf(db, userId), learning ? loadMeaning(db) : undefined));
      return;
    }
    const nodes = nodesFromAnswers(req.body);
    if (!nodes.ok) {
      res.status(400).json({ error: nodes.error });
      return;
    }
    res.json(overlapWithShared(db, shared.userId, nodes.value));
  }));

  const sendDrop = (res: Response): void => {
    res.json(getDrop(db, String(res.locals.userId), now(), dropSchedule, learning !== null));
  };

  app.get('/api/drop', requireMember, (_req: Request, res: Response) => {
    sendDrop(res);
  });

  app.post('/api/drop/seat', requireMember, requireAgreement, guardWrites, (_req: Request, res: Response) => {
    const result = saveSeat(db, String(res.locals.userId), now(), dropSchedule);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendDrop(res);
  });

  app.delete('/api/drop/seat', requireMember, guardWrites, (_req: Request, res: Response) => {
    giveUpSeat(db, String(res.locals.userId));
    sendDrop(res);
  });

  app.post('/api/drop/tables/:id/question', requireMember, requireAgreement, guardWrites, (req: Request, res: Response) => {
    const parsed = validatePost(req.body, 'question');
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const result = askQuestion(
      db,
      { ...parsed.value, userId: String(res.locals.userId), tableId: String(req.params.id ?? '') },
      now(),
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendDrop(res);
  });

  app.post('/api/drop/tables/:id/pass', requireMember, guardWrites, (req: Request, res: Response) => {
    const result = passTable(db, String(res.locals.userId), String(req.params.id ?? ''), now());
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendDrop(res);
  });

  app.post('/api/drop/tables/:id/report', requireMember, guardWrites, guardReports, (req: Request, res: Response) => {
    const result = reportDropPartner(db, String(res.locals.userId), String(req.params.id ?? ''), now());
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendDrop(res);
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found.' });
  });

  if (options.ogImagePath) {
    const ogImagePath = options.ogImagePath;
    app.get(OG_IMAGE_PATH, (_req: Request, res: Response, next: NextFunction) => {
      if (!fs.existsSync(ogImagePath)) {
        next();
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(ogImagePath);
    });
  }

  if (options.indexHtml) {
    const loadIndexHtml = options.indexHtml;
    const lookupFn = options.inviteLookup ?? ((code: string): InviteLookup => lookupInvite(db, code, now()));
    app.get('/join/:code', async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rawCode = typeof req.params.code === 'string' ? req.params.code : '';
        const normalized = normalizeInviteCode(rawCode);
        const lookup = normalized
          ? await lookupInviteWithTimeout(lookupFn, normalized, options.inviteLookupTimeoutMs)
          : { valid: false, inviterName: null };
        const origin = resolvePublicOrigin(
          req,
          options.publicOrigin ?? process.env.PUBLIC_APP_ORIGIN,
          options.origin ?? process.env.APP_ORIGIN,
        );
        const template = await loadIndexHtml(req);
        const html = injectHeadMetadata(template, buildInviteMetadata({ lookup, origin, rawCode }));
        res.status(200);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(html);
      } catch (error) {
        next(error);
      }
    });
  }

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (isUriError(err)) {
      sendInvalidUrlResponse(req, res);
      return;
    }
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
