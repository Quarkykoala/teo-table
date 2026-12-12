import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureStartupInvites, parseInviteCount, startSessionPurgeSchedule } from './src/server/accounts.ts';
import { createApp } from './src/server/app.ts';
import { createDatabase, migrate, seedIfEmpty } from './src/server/db.ts';
import { createEmailSenderFromEnv } from './src/server/email.ts';
import { buildDefaultMeta, injectHtmlMeta, renderPromptPageHtml, resolveOrigin } from './src/server/og.ts';
import { isUriError, sendInvalidUrlResponse } from './src/server/uriErrors.ts';
import {
  dispatchWaitlistDrip,
  parseDripBatchSize,
  parseDripIntervalMinutes,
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
  migrate(db);
  const sessionPurge = startSessionPurgeSchedule(db);
  seedIfEmpty(db);

  if (!IS_DEV && !process.env.APP_ORIGIN) {
    console.warn('APP_ORIGIN is not set: passkeys will bind to whatever domain each request uses. Set it to the public https address.');
  }

  const origin = (process.env.APP_ORIGIN || `http://localhost:${PORT}`).replace(/\/+$/, '');

  // Hosts without a shell can't run `npm run moderate -- invite`, so print first invites here.
  const startupInvites = ensureStartupInvites(db, parseInviteCount(process.env.INITIAL_INVITES), Date.now());
  if (startupInvites.length > 0) {
    console.log(`Nobody has joined yet. Invite links (INITIAL_INVITES):`);
    for (const code of startupInvites) {
      console.log(`  ${origin}/join/${code}`);
    }
  }

  if (!IS_DEV && !process.env.WAITLIST_ENCRYPTION_KEY) {
    console.warn('WAITLIST_ENCRYPTION_KEY is not set: waitlist emails will not be encrypted at rest.');
  }

  const dripEnabled = /^(1|true|yes)$/i.test((process.env.WAITLIST_DRIP_ENABLED || '').trim());
  const dripBatchSize = parseDripBatchSize(process.env.WAITLIST_DRIP_BATCH_SIZE);
  const dripIntervalMinutes = parseDripIntervalMinutes(process.env.WAITLIST_DRIP_INTERVAL_MINUTES);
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
    console.log(
      `Waitlist drip enabled: up to ${dripBatchSize} invite(s) every ${dripIntervalMinutes} minute(s).`,
    );
  }

  const app = createApp({ db, production: !IS_DEV });

  if (IS_DEV) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    const devIndexPath = path.resolve(__dirname, 'index.html');
    app.get('/prompts/:id', async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rawTemplate = fs.readFileSync(devIndexPath, 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const origin = resolveOrigin(req);
        const rendered = renderPromptPageHtml(db, String(req.params.id ?? ''), transformed, origin);
        res.status(rendered.status).setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(rendered.html);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexPath = path.join(distPath, 'index.html');
    if (!fs.existsSync(indexPath)) {
      throw new Error('dist/index.html is missing. Run `npm run build` before `npm start`.');
    }
    const indexHtml = fs.readFileSync(indexPath, 'utf8');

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
      const origin = resolveOrigin(req);
      const rendered = renderPromptPageHtml(db, String(req.params.id ?? ''), indexHtml, origin);
      res.status(rendered.status).setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(rendered.html);
    });
    app.get('*', (req: Request, res: Response) => {
      const origin = resolveOrigin(req);
      const canonicalPath = req.path.startsWith('/join/') ? req.path : '/';
      const html = injectHtmlMeta(indexHtml, buildDefaultMeta(origin, canonicalPath));
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(html);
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
  });

  const shutdown = (signal: string): void => {
    console.log(`${signal} received, closing.`);
    sessionPurge.stop();
    if (dripTimer) {
      clearInterval(dripTimer);
      dripTimer = null;
    }
    server.close(() => {
      db.close();
      process.exit(0);
    });
    // Do not hang forever on keep-alive connections.
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((error: unknown) => {
  console.error('Failed to start TwoTable:', error);
  process.exit(1);
});
