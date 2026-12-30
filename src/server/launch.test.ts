/** Production hardening: headers, cookies, per-network limits, and readers costing no rows. */

import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import fs from 'node:fs';
import http, { type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRootInvites } from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';

type Db = CreateAppOptions['db'];

async function withServer(
  options: Omit<CreateAppOptions, 'db'>,
  run: (baseUrl: string, db: Db) => Promise<void>,
): Promise<void> {
  const db = createDatabase(':memory:');
  const server: Server = createApp({ db, passkeys: fakePasskeys(), ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`, db);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    db.close();
  }
}

async function member(baseUrl: string, db: Db, name: string): Promise<string> {
  const [code] = createRootInvites(db, 1, Date.now());
  return (await joinWithInvite(baseUrl, code, name)).cookie;
}

function post(baseUrl: string, path: string, body: unknown, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) {
    headers.cookie = cookie;
  }
  return fetch(`${baseUrl}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}

function typedPost(text: string): Record<string, unknown> {
  return { text, anonymous: false, composeMs: 5_000, keystrokes: text.length };
}

function countUsers(db: Db): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

interface RawHttpResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function rawRequest(
  baseUrl: string,
  path: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Promise<RawHttpResponse> {
  const { hostname, port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname,
        port,
        path,
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('production sends a Secure session cookie and security headers', async () => {
  await withServer({ production: true }, async (baseUrl, db) => {
    const [code] = createRootInvites(db, 1, Date.now());
    const started = await post(baseUrl, '/api/auth/register/options', { inviteCode: code, displayName: 'Pat', adult: true, acceptTerms: true });
    const { ceremonyId, options } = (await started.json()) as { ceremonyId: string; options: { challenge: string } };
    const joined = await post(baseUrl, '/api/auth/register/verify', {
      ceremonyId,
      response: { id: 'secure-cookie-credential', challenge: options.challenge },
    });
    const cookie = joined.headers.get('set-cookie') ?? '';
    assert.match(cookie, /^tt_session=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Lax/);

    const response = await fetch(`${baseUrl}/api/me`);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.match(response.headers.get('permissions-policy') ?? '', /microphone=\(self\)/);
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000');
  });
});

test('development cookies are not Secure, so http://localhost works', async () => {
  await withServer({}, async (baseUrl, db) => {
    const cookieHeader = await member(baseUrl, db, 'Dev');
    assert.match(cookieHeader, /^tt_session=/);
    const [code] = createRootInvites(db, 1, Date.now());
    const started = await post(baseUrl, '/api/auth/register/options', { inviteCode: code, displayName: 'Lo', adult: true, acceptTerms: true });
    const { ceremonyId, options } = (await started.json()) as { ceremonyId: string; options: { challenge: string } };
    const joined = await post(baseUrl, '/api/auth/register/verify', {
      ceremonyId,
      response: { id: 'dev-cookie-credential', challenge: options.challenge },
    });
    assert.doesNotMatch(joined.headers.get('set-cookie') ?? '', /Secure/);
    assert.equal(joined.headers.get('strict-transport-security'), null);
  });
});

test('readers cost nothing: no cookie, no user row', async () => {
  await withServer({}, async (baseUrl, db) => {
    const before = countUsers(db);
    for (let index = 0; index < 5; index += 1) {
      const me = await fetch(`${baseUrl}/api/me`);
      assert.equal(me.headers.get('set-cookie'), null);
      await fetch(`${baseUrl}/api/wall`);
    }
    assert.equal(countUsers(db), before);
  });
});

test('one network cannot post past the per-network limit, even across accounts', async () => {
  await withServer({ ipRateLimit: { max: 3, windowMs: 60_000 } }, async (baseUrl, db) => {
    for (let index = 0; index < 3; index += 1) {
      const cookie = await member(baseUrl, db, `Neighbour ${index}`);
      const allowed = await post(baseUrl, '/api/prompts', typedPost(`Neighbour number ${index} asks?`), cookie);
      assert.equal(allowed.status, 201);
    }
    const cookie = await member(baseUrl, db, 'One too many');
    const blocked = await post(baseUrl, '/api/prompts', typedPost('One account too many?'), cookie);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  });
});

test('one network cannot mass-report posts, even across accounts', async () => {
  await withServer({ reportRateLimit: { max: 2, windowMs: 60_000 } }, async (baseUrl, db) => {
    const author = await member(baseUrl, db, 'Author');
    const created = await post(baseUrl, '/api/prompts', typedPost('A post someone dislikes?'), author);
    const { prompt } = (await created.json()) as { prompt: { id: number } };

    for (let index = 0; index < 2; index += 1) {
      const reporter = await member(baseUrl, db, `Reporter ${index}`);
      const allowed = await post(baseUrl, '/api/reports', { itemType: 'prompt', itemId: prompt.id }, reporter);
      assert.equal(allowed.status, 200);
    }
    const reporter = await member(baseUrl, db, 'Reporter 3');
    const blocked = await post(baseUrl, '/api/reports', { itemType: 'prompt', itemId: prompt.id }, reporter);
    assert.equal(blocked.status, 429);

    const wall = (await (await fetch(`${baseUrl}/api/wall`)).json()) as { prompts: Array<{ id: number }> };
    assert.ok(wall.prompts.some((item) => item.id === prompt.id), 'post stays visible');
  });
});

test('guessing invite codes is rate limited', async () => {
  await withServer({ authRateLimit: { max: 5, windowMs: 60_000 } }, async (baseUrl) => {
    for (let index = 0; index < 5; index += 1) {
      const response = await fetch(`${baseUrl}/api/invites/ABCDEFGHJK`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { valid: false, inviterName: null });
    }
    const blocked = await fetch(`${baseUrl}/api/invites/ABCDEFGHJK`);
    assert.equal(blocked.status, 429);
  });
});

function varyTokens(response: Response): string[] {
  return (response.headers.get('vary') ?? '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
}

function assertApiNoStoreHeaders(response: Response, label: string): void {
  assert.equal(response.headers.get('cache-control'), 'no-store', `${label}: expected Cache-Control: no-store`);
  assert.ok(varyTokens(response).includes('cookie'), `${label}: expected Vary to include Cookie`);
  assert.equal(response.headers.get('etag'), null, `${label}: expected no ETag`);
}

test('API routes set Cache-Control: no-store, Vary: Cookie, and omit ETag across success and error responses', async () => {
  await withServer({ production: true }, async (baseUrl, db) => {
    const cookie = await member(baseUrl, db, 'Casey');

    // Seed enough prompts so /api/wall exceeds compression's 1 KB threshold and merges Vary headers.
    for (let index = 0; index < 8; index += 1) {
      const created = await post(
        baseUrl,
        '/api/prompts',
        typedPost(`A thoughtful dinner question number ${index} about how we spend our weekends together?`),
        cookie,
      );
      assert.equal(created.status, 201);
      assertApiNoStoreHeaders(created, 'POST /api/prompts');
    }

    const checks: Array<{ label: string; response: Response; status: number }> = [
      { label: 'GET /api/health', response: await fetch(`${baseUrl}/api/health`), status: 200 },
      { label: 'GET /api/me (anon)', response: await fetch(`${baseUrl}/api/me`), status: 200 },
      { label: 'GET /api/me (auth)', response: await fetch(`${baseUrl}/api/me`, { headers: { cookie } }), status: 200 },
      { label: 'GET /api/me/posts (401)', response: await fetch(`${baseUrl}/api/me/posts`), status: 401 },
      {
        label: 'GET /api/me/posts (auth)',
        response: await fetch(`${baseUrl}/api/me/posts`, { headers: { cookie } }),
        status: 200,
      },
      { label: 'GET /api/invites/:code', response: await fetch(`${baseUrl}/api/invites/TESTCODE00`), status: 200 },
      { label: 'GET /api/invites (401)', response: await fetch(`${baseUrl}/api/invites`), status: 401 },
      {
        label: 'GET /api/invites (auth)',
        response: await fetch(`${baseUrl}/api/invites`, { headers: { cookie } }),
        status: 200,
      },
      {
        label: 'POST /api/auth/signin/options',
        response: await post(baseUrl, '/api/auth/signin/options', {}),
        status: 200,
      },
      {
        label: 'GET /api/wall',
        response: await fetch(`${baseUrl}/api/wall?limit=20`, { headers: { 'accept-encoding': 'gzip' } }),
        status: 200,
      },
      { label: 'GET /api/unknown (404)', response: await fetch(`${baseUrl}/api/unknown`), status: 404 },
      {
        label: 'POST /api/me invalid JSON (400)',
        response: await fetch(`${baseUrl}/api/me`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: '{invalid',
        }),
        status: 400,
      },
    ];

    for (const { label, response, status } of checks) {
      assert.equal(response.status, status, `${label}: unexpected status`);
      assertApiNoStoreHeaders(response, label);
    }

    const wallResponse = checks.find((c) => c.label === 'GET /api/wall')!.response;
    assert.ok(
      varyTokens(wallResponse).includes('accept-encoding'),
      'GET /api/wall: expected gzip compression to preserve Accept-Encoding alongside Cookie in Vary',
    );
  });
});

test('API 500 error responses still include Cache-Control: no-store, Vary: Cookie, and no ETag', async () => {
  const failingPasskeys = {
    ...fakePasskeys(),
    async authenticationOptions() {
      throw new Error('simulated passkey failure');
    },
  };
  await withServer({ passkeys: failingPasskeys }, async (baseUrl) => {
    const response = await post(baseUrl, '/api/auth/signin/options', {});
    assert.equal(response.status, 500);
    assertApiNoStoreHeaders(response, 'POST /api/auth/signin/options (500)');
  });
});

test('conditional requests with If-None-Match on /api routes never return 304', async () => {
  await withServer({}, async (baseUrl) => {
    for (const route of ['/api/me', '/api/wall?limit=20', '/api/health']) {
      for (const ifNoneMatch of ['W/"test-etag"', '*']) {
        const response = await fetch(`${baseUrl}${route}`, {
          headers: { 'if-none-match': ifNoneMatch },
        });
        assert.equal(response.status, 200, `${route} with If-None-Match: ${ifNoneMatch} should return 200`);
        assertApiNoStoreHeaders(response, `${route} (${ifNoneMatch})`);
      }
    }
  });
});

test('static routes keep their Cache-Control and ETag headers without Vary: Cookie', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twotable-static-'));
  const assetsDir = path.join(tmpDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const indexPath = path.join(tmpDir, 'index.html');
  fs.writeFileSync(indexPath, '<!doctype html><html><body>TwoTable</body></html>');
  fs.writeFileSync(path.join(assetsDir, 'index-test.js'), 'console.log("twotable");');

  const db = createDatabase(':memory:');
  const app = createApp({ db, passkeys: fakePasskeys(), production: true });
  app.use(
    '/assets',
    express.static(assetsDir, {
      immutable: true,
      maxAge: 60 * 60 * 24 * 365 * 1000,
      fallthrough: false,
    }),
  );
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexPath);
  });

  const server: Server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const html = await fetch(`${baseUrl}/`);
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('cache-control'), 'no-cache');
    assert.ok(html.headers.get('etag'), 'HTML route should retain ETag');
    assert.ok(!varyTokens(html).includes('cookie'), 'HTML route should not vary on Cookie');
    assert.equal(html.headers.get('x-frame-options'), 'DENY');

    const asset = await fetch(`${baseUrl}/assets/index-test.js`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.ok(asset.headers.get('etag'), 'Asset route should retain ETag');
    assert.ok(!varyTokens(asset).includes('cookie'), 'Asset route should not vary on Cookie');
    assert.equal(asset.headers.get('x-content-type-options'), 'nosniff');

    const api = await fetch(`${baseUrl}/api/health`);
    assert.equal(api.status, 200);
    assertApiNoStoreHeaders(api, 'GET /api/health with static routes mounted');
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('www host redirects permanently to canonical apex origin with path, query, and HSTS preserved', async () => {
  await withServer({ production: true, origin: 'https://curiousdates.com' }, async (baseUrl) => {
    const rootGet = await rawRequest(baseUrl, '/', {
      method: 'GET',
      headers: { Host: 'www.curiousdates.com' },
    });
    assert.equal(rootGet.status, 301);
    assert.equal(rootGet.headers.location, 'https://curiousdates.com/');
    assert.equal(rootGet.headers['strict-transport-security'], 'max-age=31536000');

    const rootHead = await rawRequest(baseUrl, '/', {
      method: 'HEAD',
      headers: { Host: 'www.curiousdates.com' },
    });
    assert.equal(rootHead.status, 301);
    assert.equal(rootHead.headers.location, 'https://curiousdates.com/');
    assert.equal(rootHead.headers['strict-transport-security'], 'max-age=31536000');

    const queryHead = await rawRequest(baseUrl, '/test?a=1', {
      method: 'HEAD',
      headers: { Host: 'www.curiousdates.com' },
    });
    assert.equal(queryHead.status, 301);
    assert.equal(queryHead.headers.location, 'https://curiousdates.com/test?a=1');
    assert.equal(queryHead.headers['strict-transport-security'], 'max-age=31536000');

    const wallGet = await rawRequest(baseUrl, '/wall?limit=20', {
      method: 'GET',
      headers: { Host: 'WWW.CURIOUSDATES.COM:443' },
    });
    assert.equal(wallGet.status, 301);
    assert.equal(wallGet.headers.location, 'https://curiousdates.com/wall?limit=20');

    const apiPost = await rawRequest(baseUrl, '/api/auth/signout', {
      method: 'POST',
      headers: { Host: 'www.curiousdates.com' },
    });
    assert.equal(apiPost.status, 308);
    assert.equal(apiPost.headers.location, 'https://curiousdates.com/api/auth/signout');
    assert.equal(apiPost.headers['strict-transport-security'], 'max-age=31536000');
  });
});

test('canonical apex host and other non-www hosts are not redirected (no redirect loop)', async () => {
  await withServer({ production: true, origin: 'https://curiousdates.com' }, async (baseUrl) => {
    const apex = await rawRequest(baseUrl, '/api/health', {
      method: 'GET',
      headers: { Host: 'curiousdates.com' },
    });
    assert.equal(apex.status, 200);
    assert.equal(apex.headers.location, undefined);
    assert.equal(apex.headers['strict-transport-security'], 'max-age=31536000');

    const railwayTemp = await rawRequest(baseUrl, '/api/health', {
      method: 'GET',
      headers: { Host: 'twotable-production.up.railway.app' },
    });
    assert.equal(railwayTemp.status, 200);
    assert.equal(railwayTemp.headers.location, undefined);
  });
});

test('origin already starting with www does not cause a redirect loop', async () => {
  await withServer({ production: true, origin: 'https://www.curiousdates.com' }, async (baseUrl) => {
    const response = await rawRequest(baseUrl, '/api/health', {
      method: 'GET',
      headers: { Host: 'www.curiousdates.com' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.location, undefined);
  });
});
