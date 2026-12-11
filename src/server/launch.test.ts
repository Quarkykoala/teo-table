/** Production hardening: headers, cookies, per-network limits, and readers costing no rows. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import http, { type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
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
    const started = await post(baseUrl, '/api/auth/register/options', { inviteCode: code, displayName: 'Pat' });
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
    const started = await post(baseUrl, '/api/auth/register/options', { inviteCode: code, displayName: 'Lo' });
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

test('www host redirects permanently to canonical apex origin with path, query, and HSTS preserved', async () => {
  await withServer({ production: true, origin: 'https://curiousdates.com' }, async (baseUrl) => {
    const rootGet = await rawRequest(baseUrl, '/', {
      method: 'GET',
      headers: { Host: 'www.curiousdates.com' },
    });
    assert.equal(rootGet.status, 301);
    assert.equal(rootGet.headers.location, 'https://curiousdates.com/');
    assert.equal(rootGet.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');

    const rootHead = await rawRequest(baseUrl, '/', {
      method: 'HEAD',
      headers: { Host: 'www.curiousdates.com' },
    });
    assert.equal(rootHead.status, 301);
    assert.equal(rootHead.headers.location, 'https://curiousdates.com/');
    assert.equal(rootHead.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');

    const queryHead = await rawRequest(baseUrl, '/test?a=1', {
      method: 'HEAD',
      headers: { Host: 'www.curiousdates.com' },
    });
    assert.equal(queryHead.status, 301);
    assert.equal(queryHead.headers.location, 'https://curiousdates.com/test?a=1');
    assert.equal(queryHead.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');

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
    assert.equal(apiPost.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');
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
    assert.equal(apex.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');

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
