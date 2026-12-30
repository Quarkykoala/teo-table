import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureStartupInvites, parseInviteCount, startSessionPurgeSchedule } from './src/server/accounts.ts';
import { createApp } from './src/server/app.ts';
import { createIpCountryLookup } from './src/server/ipCountry.ts';
import { createDatabase, seedIfEmpty } from './src/server/db.ts';
import { createEmailSenderFromEnv } from './src/server/email.ts';
import { renderPromptPageHtml, resolveOrigin } from './src/server/og.ts';
import { startDropSchedule } from './src/server/drop.ts';
import { addWallToSavedMaps, repairSavedMaps } from './src/server/loveMap.ts';
import { createDecisionsFromEnv } from './src/server/decide.ts';
import { createMapReaderFromEnv } from './src/server/mapReader.ts';
import { parseDropSchedule } from './src/server/dropSchedule.ts';
import { startRetentionSchedule } from './src/server/retention.ts';
import { createShutdownHandler } from './src/server/shutdown.ts';
import { isUriError, sendInvalidUrlResponse } from './src/server/uriErrors.ts';
import {
  dispatchWaitlistDrip,
  encryptPlainWaitlistEntries,
  estimatedWaitHours,
  parseDripBatchSize,
  parseDripDailyCap,
  parseDripIntervalMinutes,
  parseDripMinWaitHours,
  parseInviteExpiryDays,
} from './src/server/waitlist.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT) || 3000;
const DATABASE_PATH = process.env.DATABASE_PATH || 'data/wall.db';
// Dev only when asked for (`npm run dev`); a plain `npm start` is always production.
const IS_DEV = process.argv.includes('--dev');
process.env.NODE_ENV = IS_DEV ? 'development' : 'production';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

async function startServer(): Promise<void> {
  if (!DATABASE_PATH.startsWith(':')) {
    fs.mkdirSync(path.dirname(path.resolve(DATABASE_PATH)), { recursive: true });
  }

  const db = createDatabase(DATABASE_PATH);
  const sessionPurge = startSessionPurgeSchedule(db);
  seedIfEmpty(db);
  const repairedMaps = repairSavedMaps(db);
  if (repairedMaps > 0) {
    console.log(`Made the quotes whole on ${repairedMaps} Identity Map(s) saved before they were kept whole.`);
  }
  const grownMaps = addWallToSavedMaps(db);
  if (grownMaps > 0) {
    console.log(`Added earlier wall posts to ${grownMaps} Identity Map(s).`);
  }
  const encryptedCount = encryptPlainWaitlistEntries(db, process.env.WAITLIST_ENCRYPTION_KEY);
  if (encryptedCount > 0) {
    console.log(`Encrypted ${encryptedCount} waitlist address(es) stored before WAITLIST_ENCRYPTION_KEY was set.`);
  }
  const dropSchedule = parseDropSchedule(process.env);
  const retention = startRetentionSchedule(db);
  const decisions = createDecisionsFromEnv(process.env, !IS_DEV);
  const drop = startDropSchedule(db, decisions?.features.has('matching') ? decisions.decide : null);

  if (!IS_DEV && !process.env.APP_ORIGIN) {
    console.warn('APP_ORIGIN is not set: passkeys will bind to whatever domain each request uses. Set it to the public https address.');
  }

  const origin = (process.env.PUBLIC_APP_ORIGIN || process.env.APP_ORIGIN || `http://localhost:${PORT}`).replace(
    /\/+$/,
    '',
  );

  // Hosts without a shell can't run `npm run moderate -- invite`, so print first invites here.
  const startupInvites = ensureStartupInvites(db, parseInviteCount(process.env.INITIAL_INVITES), Date.now());
  if (startupInvites.length > 0) {
    console.log(`Nobody has joined yet. Invite links (INITIAL_INVITES):`);
    for (const code of startupInvites) {
      console.log(`  ${origin}/join/${code}`);
    }
  }

  const distPath = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distPath, 'index.html');
  const devIndexPath = path.resolve(__dirname, 'index.html');
  let cachedProdHtml: string | null = null;
  if (!IS_DEV) {
    if (!fs.existsSync(distIndexPath)) {
      throw new Error('dist/index.html is missing. Run `npm run build` before `npm start`.');
    }
    cachedProdHtml = fs.readFileSync(distIndexPath, 'utf-8');
  }

  if (!IS_DEV && !process.env.WAITLIST_ENCRYPTION_KEY) {
    console.warn('WAITLIST_ENCRYPTION_KEY is not set: waitlist emails will not be encrypted at rest.');
  }

  if (!IS_DEV && !process.env.PRIVACY_CONTACT_EMAIL) {
    console.warn('PRIVACY_CONTACT_EMAIL is not set: /privacy and /terms cannot tell people how to reach you.');
  }

  const dripEnabled = /^(1|true|yes)$/i.test((process.env.WAITLIST_DRIP_ENABLED || '').trim());
  const dripBatchSize = parseDripBatchSize(process.env.WAITLIST_DRIP_BATCH_SIZE);
  const dripIntervalMinutes = parseDripIntervalMinutes(process.env.WAITLIST_DRIP_INTERVAL_MINUTES);
  const dripMinWaitMs = parseDripMinWaitHours(process.env.WAITLIST_MIN_WAIT_HOURS) * 60 * 60_000;
  const dripDailyCap = parseDripDailyCap(process.env.WAITLIST_DAILY_CAP);
  const inviteExpiryMs = parseInviteExpiryDays(process.env.WAITLIST_INVITE_EXPIRY_DAYS) * 24 * 60 * 60_000;
  let dripTimer: NodeJS.Timeout | null = null;
  let dripRunning = false;

  if (dripEnabled && dripBatchSize > 0) {
    const emailSender = createEmailSenderFromEnv(process.env);
    const runDrip = async (): Promise<void> => {
      if (dripRunning) {
        return;
      }
      dripRunning = true;
      try {
        const result = await dispatchWaitlistDrip(db, {
          batchSize: dripBatchSize,
          appOrigin: origin,
          emailSender,
          inviteExpiryMs,
          minWaitMs: dripMinWaitMs,
          dailyCap: dripDailyCap,
          encryptionKey: process.env.WAITLIST_ENCRYPTION_KEY,
        });
        if (result.invitedCount > 0 || result.bouncedCount > 0 || result.failedCount > 0 || result.expiredCount > 0) {
          console.log(
            `[waitlist-drip] invited=${result.invitedCount} bounced=${result.bouncedCount} failed=${result.failedCount} expired=${result.expiredCount}`,
          );
        }
      } catch (error) {
        console.error('[waitlist-drip] failed:', error);
      } finally {
        dripRunning = false;
      }
    };
    dripTimer = setInterval(() => {
      void runDrip();
    }, dripIntervalMinutes * 60_000);
    dripTimer.unref();
    const estimatedWait = estimatedWaitHours(db, { minWaitMs: dripMinWaitMs, dailyCap: dripDailyCap });
    console.log(
      `Waitlist drip enabled: up to ${dripBatchSize} invite(s) per run and ${dripDailyCap} per day, after ${dripMinWaitMs / 60_000} minute(s) of waiting, every ${dripIntervalMinutes} minute(s).` +
        (Number.isFinite(estimatedWait) ? ` A new signup waits about ${estimatedWait} hour(s).` : ''),
    );
  }

  let viteServer: Awaited<ReturnType<(typeof import('vite'))['createServer']>> | null = null;
  if (IS_DEV) {
    const { createServer } = await import('vite');
    viteServer = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
  }

  const countryForIp = createIpCountryLookup();
  const app = createApp({
    db,
    countryForIp,
    dropSchedule,
    mapReader: createMapReaderFromEnv(process.env),
    decisions,
    production: !IS_DEV,
    publicOrigin: process.env.PUBLIC_APP_ORIGIN,
    ogImagePath: IS_DEV ? path.resolve(__dirname, 'public', 'og-invite.png') : path.join(distPath, 'og-invite.png'),
    indexHtml: async (req: Request) => {
      if (IS_DEV && viteServer) {
        const raw = fs.readFileSync(devIndexPath, 'utf-8');
        return viteServer.transformIndexHtml(req.originalUrl, raw);
      }
      return cachedProdHtml ?? fs.readFileSync(distIndexPath, 'utf-8');
    },
  });

  if (IS_DEV && viteServer) {
    const devVite = viteServer;
    app.get('/prompts/:id', async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rawTemplate = fs.readFileSync(devIndexPath, 'utf-8');
        const transformed = await devVite.transformIndexHtml(req.originalUrl, rawTemplate);
        const reqOrigin = resolveOrigin(req, process.env.PUBLIC_APP_ORIGIN || process.env.APP_ORIGIN);
        const rendered = renderPromptPageHtml(db, String(req.params.id ?? ''), transformed, reqOrigin);
        res.status(rendered.status).setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(rendered.html);
      } catch (err) {
        next(err);
      }
    });
    app.use(devVite.middlewares);
  } else {
    const prodHtml = cachedProdHtml ?? fs.readFileSync(distIndexPath, 'utf-8');
    // Hashed build files never change, so browsers can keep them for a year.
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        immutable: true,
        maxAge: ONE_YEAR_SECONDS * 1000,
        fallthrough: false,
      }),
    );
    app.use(express.static(distPath, { index: false, maxAge: '1h' }));
    app.get('/prompts/:id', (req: Request, res: Response) => {
      const reqOrigin = resolveOrigin(req, process.env.PUBLIC_APP_ORIGIN || process.env.APP_ORIGIN);
      const rendered = renderPromptPageHtml(db, String(req.params.id ?? ''), prodHtml, reqOrigin);
      res.status(rendered.status).setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(rendered.html);
    });
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(distIndexPath);
    });
    app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (isUriError(err)) {
        sendInvalidUrlResponse(req, res);
        return;
      }
      const status = typeof err === 'object' && err !== null && 'status' in err ? Number(err.status) : 500;
      res.status(status === 404 ? 404 : 500).end();
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`TwoTable listening on http://localhost:${PORT} (${IS_DEV ? 'development' : 'production'})`);
    // Load the IP-to-country data (~1 s) now, so the first country picker doesn't wait for it.
    setTimeout(() => countryForIp('8.8.8.8'), 2_000).unref();
  });

  const shutdownHandler = createShutdownHandler({ server, db });
  const shutdown = (signal: string): void => {
    sessionPurge.stop();
    retention.stop();
    drop.stop();
    if (dripTimer) {
      clearInterval(dripTimer);
      dripTimer = null;
    }
    shutdownHandler(signal);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((error: unknown) => {
  console.error('Failed to start TwoTable:', error);
  process.exit(1);
});
