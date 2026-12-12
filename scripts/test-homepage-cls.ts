import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { createApp } from '../src/server/app.ts';
import { createDatabase, migrate, seedIfEmpty } from '../src/server/db.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');
const SCREENSHOT_DIR = process.env.CLS_SCREENSHOT_DIR || '';

type Viewport = { name: 'desktop' | 'mobile'; width: number; height: number; mobile: boolean };

const VIEWPORTS: Viewport[] = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true },
];

interface MeScenario {
  status: number;
  body: Record<string, unknown>;
  gate?: Promise<void>;
  onRequest?: () => void;
}

function findChromeBinary(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (val: Record<string, unknown>) => void; reject: (err: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data)) as CdpMessage;
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(msg.error.message));
          } else {
            entry.resolve(msg.result ?? {});
          }
        }
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error(`Failed to connect to CDP at ${wsUrl}`)), { once: true });
    });
    return new CdpClient(ws);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`Runtime.evaluate exception: ${JSON.stringify(result.exceptionDetails)}`);
    }
    const remote = result.result as { value?: T } | undefined;
    return remote?.value as T;
  }

  close(): void {
    this.ws.close();
  }
}

async function waitFor<T>(fn: () => Promise<T | false | null | undefined>, timeoutMs = 8000, label = 'condition'): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) {
      return value;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`);
}

function createGate(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function buildObserverScript(initialHint: string | null): string {
  const hintSetup =
    initialHint === null
      ? `try { localStorage.removeItem('tt-signed-in'); } catch {}`
      : `try { localStorage.setItem('tt-signed-in', ${JSON.stringify(initialHint)}); } catch {}`;

  return `
    ${hintSetup}
    window.__cls = 0;
    window.__shifts = [];
    window.__heroHistory = [];
    window.__heroSwaps = 0;

    try {
      const po = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) {
            window.__cls += entry.value;
            window.__shifts.push({ value: entry.value, startTime: entry.startTime });
          }
        }
      });
      po.observe({ type: 'layout-shift', buffered: true });
    } catch {}

    const recordHeroState = () => {
      const hasHero = Boolean(document.querySelector('section.sketch-hero'));
      const hasIntro = Boolean(document.querySelector('section.wall-intro'));
      const state = hasHero ? 'hero' : hasIntro ? 'intro' : 'none';
      const prev = window.__heroHistory[window.__heroHistory.length - 1];
      if (state !== 'none' && state !== prev) {
        if (prev && prev !== state) {
          window.__heroSwaps += 1;
        }
        window.__heroHistory.push(state);
      }
    };

    const mo = new MutationObserver(recordHeroState);
    mo.observe(document, { childList: true, subtree: true });
    window.addEventListener('DOMContentLoaded', recordHeroState);
  `;
}

describe('homepage CLS and session hint stability (headless Chromium)', () => {
  const chromePath = findChromeBinary();
  let server: http.Server;
  let baseUrl = '';
  let chromeProc: ChildProcess | null = null;
  let chromeUserDataDir = '';
  let chromeDebugPort = 0;
  let currentMeScenario: MeScenario = {
    status: 200,
    body: { signedIn: false, displayName: null, invitesLeft: 0 },
  };
  let db: ReturnType<typeof createDatabase>;

  before(async () => {
    assert.ok(chromePath, 'Headless Chrome/Chromium binary is required to run browser CLS tests');
    assert.ok(
      fs.existsSync(path.join(DIST_DIR, 'index.html')),
      'dist/index.html is missing — run `npm run build` before `npm run test:cls`',
    );

    db = createDatabase(':memory:');
    migrate(db);
    seedIfEmpty(db);

    const rootApp = express();
    rootApp.get('/api/me', async (_req: Request, res: Response) => {
      const scenario = currentMeScenario;
      scenario.onRequest?.();
      if (scenario.gate) {
        await scenario.gate;
      }
      res.status(scenario.status).json(scenario.body);
    });

    rootApp.use(createApp({ db, production: false }));
    rootApp.use('/assets', express.static(path.join(DIST_DIR, 'assets')));
    rootApp.use(express.static(DIST_DIR, { index: false }));
    rootApp.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });

    server = http.createServer(rootApp);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    baseUrl = `http://127.0.0.1:${address.port}`;

    chromeUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twotable-cls-chrome-'));
    chromeProc = spawn(
      chromePath,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--remote-debugging-port=0',
        `--user-data-dir=${chromeUserDataDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    chromeDebugPort = await new Promise<number>((resolve, reject) => {
      let stderrBuf = '';
      const timer = setTimeout(() => reject(new Error(`Chrome did not start in time: ${stderrBuf}`)), 10000);
      chromeProc!.stderr!.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString();
        const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderrBuf);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
      chromeProc!.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Chrome exited early with code ${code}: ${stderrBuf}`));
      });
    });
  });

  after(async () => {
    try {
      if (chromeProc && chromeProc.exitCode === null) {
        chromeProc.kill('SIGTERM');
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            if (chromeProc && chromeProc.exitCode === null) {
              chromeProc.kill('SIGKILL');
            }
            resolve();
          }, 2000);
          chromeProc!.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
    } finally {
      if (server) {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      if (db) {
        db.close();
      }
      if (chromeUserDataDir) {
        try {
          fs.rmSync(chromeUserDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        } catch {
          // Ignore transient lock files from exiting Chrome subprocesses.
        }
      }
    }
  });

  async function openPage(viewport: Viewport, initialHint: string | null) {
    const targetRes = await fetch(`http://127.0.0.1:${chromeDebugPort}/json/new?about:blank`, { method: 'PUT' });
    const target = (await targetRes.json()) as { id: string; webSocketDebuggerUrl: string };
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.mobile ? 2 : 1,
      mobile: viewport.mobile,
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: buildObserverScript(initialHint),
    });

    const close = async () => {
      cdp.close();
      await fetch(`http://127.0.0.1:${chromeDebugPort}/json/close/${target.id}`);
    };

    const captureScreenshot = async (filename: string) => {
      if (!SCREENSHOT_DIR) return;
      const result = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const data = result.data as string;
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      fs.writeFileSync(path.join(SCREENSHOT_DIR, filename), Buffer.from(data, 'base64'));
    };

    return { cdp, close, captureScreenshot };
  }

  for (const viewport of VIEWPORTS) {
    test(`[${viewport.name} ${viewport.width}x${viewport.height}] unauthenticated load renders SketchHero immediately with zero swaps and CLS < 0.1`, async () => {
      const meGate = createGate();
      let meRequested = false;
      currentMeScenario = {
        status: 200,
        body: { signedIn: false, displayName: null, invitesLeft: 0 },
        gate: meGate.promise,
        onRequest: () => {
          meRequested = true;
        },
      };

      const { cdp, close, captureScreenshot } = await openPage(viewport, null);
      try {
        await cdp.send('Page.navigate', { url: `${baseUrl}/` });

        // Wait for React to mount and /api/me to be in-flight.
        await waitFor(
          async () =>
            meRequested &&
            (await cdp.evaluate<boolean>(`Boolean(document.querySelector('section.sketch-hero'))`)),
          8000,
          'initial SketchHero while /api/me is pending',
        );

        const beforeMe = await cdp.evaluate<{
          hasHero: boolean;
          hasIntro: boolean;
          hasInviteInput: boolean;
          hasPasskeyBtn: boolean;
          hasComposer: boolean;
          hasMyPosts: boolean;
          imgWidthAttr: string | null;
          imgHeightAttr: string | null;
        }>(`(() => {
          const img = document.querySelector('img.sketch-hero-art');
          return {
            hasHero: Boolean(document.querySelector('section.sketch-hero')),
            hasIntro: Boolean(document.querySelector('section.wall-intro')),
            hasInviteInput: Boolean(document.querySelector('#invite-code-input')),
            hasPasskeyBtn: Boolean(document.querySelector('.sketch-hero-actions .button-primary')),
            hasComposer: Boolean(document.querySelector('textarea')),
            hasMyPosts: Array.from(document.querySelectorAll('a')).some((a) => a.textContent?.trim() === 'My posts'),
            imgWidthAttr: img?.getAttribute('width') ?? null,
            imgHeightAttr: img?.getAttribute('height') ?? null,
          };
        })()`);

        assert.equal(beforeMe.hasHero, true);
        assert.equal(beforeMe.hasIntro, false);
        assert.equal(beforeMe.hasInviteInput, true);
        assert.equal(beforeMe.hasPasskeyBtn, true);
        assert.equal(beforeMe.hasComposer, false);
        assert.equal(beforeMe.hasMyPosts, false);
        assert.equal(beforeMe.imgWidthAttr, '1447');
        assert.equal(beforeMe.imgHeightAttr, '1087');

        meGate.release();

        // Wait for hero image decode and wall feed to finish rendering.
        await waitFor(
          () =>
            cdp.evaluate<boolean>(`(() => {
              const img = document.querySelector('img.sketch-hero-art');
              const hasPrompts = document.querySelectorAll('.prompt-card').length > 0;
              return Boolean(img && img.complete && img.naturalWidth === 1447 && img.naturalHeight === 1087 && hasPrompts);
            })()`),
          8000,
          'hero image decode and wall load',
        );
        await new Promise((r) => setTimeout(r, 350));

        const afterMe = await cdp.evaluate<{
          hasHero: boolean;
          hasIntro: boolean;
          cls: number;
          heroSwaps: number;
          heroHistory: string[];
          hint: string | null;
        }>(`({
          hasHero: Boolean(document.querySelector('section.sketch-hero')),
          hasIntro: Boolean(document.querySelector('section.wall-intro')),
          cls: window.__cls,
          heroSwaps: window.__heroSwaps,
          heroHistory: window.__heroHistory,
          hint: localStorage.getItem('tt-signed-in'),
        })`);

        assert.equal(afterMe.hasHero, true);
        assert.equal(afterMe.hasIntro, false);
        assert.deepEqual(afterMe.heroHistory, ['hero']);
        assert.equal(afterMe.heroSwaps, 0, `Expected 0 hero swaps, got ${afterMe.heroSwaps} (${afterMe.heroHistory.join(' -> ')})`);
        assert.ok(afterMe.cls < 0.1, `Expected CLS < 0.1, got ${afterMe.cls}`);
        assert.equal(afterMe.hint, null);

        await captureScreenshot(`homepage-unauth-${viewport.name}.png`);
      } finally {
        meGate.release();
        await close();
      }
    });

    test(`[${viewport.name} ${viewport.width}x${viewport.height}] returning member with session hint renders wall-intro with zero hero swaps and defers auth controls`, async () => {
      const meGate = createGate();
      let meRequested = false;
      currentMeScenario = {
        status: 200,
        body: { signedIn: true, displayName: 'Alice', invitesLeft: 3 },
        gate: meGate.promise,
        onRequest: () => {
          meRequested = true;
        },
      };

      const { cdp, close, captureScreenshot } = await openPage(viewport, '1');
      try {
        await cdp.send('Page.navigate', { url: `${baseUrl}/` });

        await waitFor(
          async () =>
            meRequested &&
            (await cdp.evaluate<boolean>(`Boolean(document.querySelector('section.wall-intro'))`)),
          8000,
          'initial wall-intro while /api/me is pending',
        );

        const beforeMe = await cdp.evaluate<{
          hasHero: boolean;
          hasIntro: boolean;
          hasComposer: boolean;
          hasMyPosts: boolean;
        }>(`({
          hasHero: Boolean(document.querySelector('section.sketch-hero')),
          hasIntro: Boolean(document.querySelector('section.wall-intro')),
          hasComposer: Boolean(document.querySelector('textarea')),
          hasMyPosts: Array.from(document.querySelectorAll('a')).some((a) => a.textContent?.trim() === 'My posts'),
        })`);

        assert.equal(beforeMe.hasHero, false);
        assert.equal(beforeMe.hasIntro, true);
        assert.equal(beforeMe.hasComposer, false, 'Composer must not mount before GET /api/me resolves');
        assert.equal(beforeMe.hasMyPosts, false, 'My posts link must not mount before GET /api/me resolves');

        meGate.release();

        await waitFor(
          () =>
            cdp.evaluate<boolean>(`Boolean(
              document.querySelector('textarea') &&
              Array.from(document.querySelectorAll('a')).some((a) => a.textContent?.trim() === 'My posts')
            )`),
          8000,
          'authenticated controls after /api/me resolves',
        );
        await new Promise((r) => setTimeout(r, 350));

        const afterMe = await cdp.evaluate<{
          hasHero: boolean;
          hasIntro: boolean;
          heroSwaps: number;
          heroHistory: string[];
          hint: string | null;
        }>(`({
          hasHero: Boolean(document.querySelector('section.sketch-hero')),
          hasIntro: Boolean(document.querySelector('section.wall-intro')),
          heroSwaps: window.__heroSwaps,
          heroHistory: window.__heroHistory,
          hint: localStorage.getItem('tt-signed-in'),
        })`);

        assert.equal(afterMe.hasHero, false);
        assert.equal(afterMe.hasIntro, true);
        assert.deepEqual(afterMe.heroHistory, ['intro']);
        assert.equal(afterMe.heroSwaps, 0, `Expected 0 hero swaps, got ${afterMe.heroSwaps} (${afterMe.heroHistory.join(' -> ')})`);
        assert.equal(afterMe.hint, '1');

        await captureScreenshot(`homepage-member-${viewport.name}.png`);
      } finally {
        meGate.release();
        await close();
      }
    });

    test(`[${viewport.name} ${viewport.width}x${viewport.height}] expired session hint clears tt-signed-in and mounts SketchHero`, async () => {
      const meGate = createGate();
      let meRequested = false;
      currentMeScenario = {
        status: 200,
        body: { signedIn: false, displayName: null, invitesLeft: 0 },
        gate: meGate.promise,
        onRequest: () => {
          meRequested = true;
        },
      };

      const { cdp, close } = await openPage(viewport, '1');
      try {
        await cdp.send('Page.navigate', { url: `${baseUrl}/` });

        await waitFor(
          async () =>
            meRequested &&
            (await cdp.evaluate<boolean>(`Boolean(document.querySelector('section.wall-intro'))`)),
          8000,
          'initial wall-intro for expired hint',
        );

        meGate.release();

        await waitFor(
          () => cdp.evaluate<boolean>(`Boolean(document.querySelector('section.sketch-hero'))`),
          8000,
          'SketchHero after expired hint resolves',
        );

        const afterMe = await cdp.evaluate<{
          hasHero: boolean;
          hasIntro: boolean;
          hint: string | null;
          heroHistory: string[];
        }>(`({
          hasHero: Boolean(document.querySelector('section.sketch-hero')),
          hasIntro: Boolean(document.querySelector('section.wall-intro')),
          hint: localStorage.getItem('tt-signed-in'),
          heroHistory: window.__heroHistory,
        })`);

        assert.equal(afterMe.hasHero, true);
        assert.equal(afterMe.hasIntro, false);
        assert.equal(afterMe.hint, null, 'Expired session hint should be cleared from localStorage');
        assert.deepEqual(afterMe.heroHistory, ['intro', 'hero']);
      } finally {
        meGate.release();
        await close();
      }
    });

    test(`[${viewport.name} ${viewport.width}x${viewport.height}] /api/me error keeps SketchHero stable with zero swaps and CLS < 0.1`, async () => {
      const meGate = createGate();
      let meRequested = false;
      currentMeScenario = {
        status: 500,
        body: { error: 'Session lookup failed' },
        gate: meGate.promise,
        onRequest: () => {
          meRequested = true;
        },
      };

      const { cdp, close } = await openPage(viewport, null);
      try {
        await cdp.send('Page.navigate', { url: `${baseUrl}/` });

        await waitFor(
          async () =>
            meRequested &&
            (await cdp.evaluate<boolean>(`Boolean(document.querySelector('section.sketch-hero'))`)),
          8000,
          'initial SketchHero before /api/me error',
        );

        meGate.release();

        await waitFor(
          () => cdp.evaluate<boolean>(`Boolean(document.querySelector('.state-note.state-error[role="alert"]'))`),
          8000,
          'meError alert banner',
        );
        await new Promise((r) => setTimeout(r, 350));

        const afterMe = await cdp.evaluate<{
          hasHero: boolean;
          hasIntro: boolean;
          hasNotice: boolean;
          hasInviteInput: boolean;
          hasPasskeyBtn: boolean;
          cls: number;
          heroSwaps: number;
          heroHistory: string[];
        }>(`({
          hasHero: Boolean(document.querySelector('section.sketch-hero')),
          hasIntro: Boolean(document.querySelector('section.wall-intro')),
          hasNotice: Boolean(document.querySelector('.state-note.state-error[role="alert"]')),
          hasInviteInput: Boolean(document.querySelector('#invite-code-input')),
          hasPasskeyBtn: Boolean(document.querySelector('.sketch-hero-actions .button-primary')),
          cls: window.__cls,
          heroSwaps: window.__heroSwaps,
          heroHistory: window.__heroHistory,
        })`);

        assert.equal(afterMe.hasHero, true);
        assert.equal(afterMe.hasIntro, false);
        assert.equal(afterMe.hasNotice, true);
        assert.equal(afterMe.hasInviteInput, true);
        assert.equal(afterMe.hasPasskeyBtn, true);
        assert.deepEqual(afterMe.heroHistory, ['hero']);
        assert.equal(afterMe.heroSwaps, 0);
        assert.ok(afterMe.cls < 0.1, `Expected CLS < 0.1, got ${afterMe.cls}`);
      } finally {
        meGate.release();
        await close();
      }
    });
  }
});
