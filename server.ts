import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureStartupInvites, parseInviteCount } from './src/server/accounts.ts';
import { createApp } from './src/server/app.ts';
import { createDatabase, migrate, seedIfEmpty } from './src/server/db.ts';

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
  seedIfEmpty(db);

  if (!IS_DEV && !process.env.APP_ORIGIN) {
    console.warn('APP_ORIGIN is not set: passkeys will bind to whatever domain each request uses. Set it to the public https address.');
  }

  // Hosts without a shell can't run `npm run moderate -- invite`, so print first invites here.
  const startupInvites = ensureStartupInvites(db, parseInviteCount(process.env.INITIAL_INVITES), Date.now());
  if (startupInvites.length > 0) {
    const origin = (process.env.PUBLIC_APP_ORIGIN || process.env.APP_ORIGIN || `http://localhost:${PORT}`).replace(
      /\/+$/,
      '',
    );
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

  let viteServer: Awaited<ReturnType<(typeof import('vite'))['createServer']>> | null = null;
  if (IS_DEV) {
    const { createServer } = await import('vite');
    viteServer = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
  }

  const app = createApp({
    db,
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
    app.use(viteServer.middlewares);
  } else {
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
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(distIndexPath);
    });
    app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      const status = typeof err === 'object' && err !== null && 'status' in err ? Number(err.status) : 500;
      res.status(status === 404 ? 404 : 500).end();
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`TwoTable listening on http://localhost:${PORT} (${IS_DEV ? 'development' : 'production'})`);
  });

  const shutdown = (signal: string): void => {
    console.log(`${signal} received, closing.`);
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
