/** Malformed percent-encoded URL handling: HTTP 400 with security headers, HTML or JSON. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createRootInvites } from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys } from './fakePasskeys.ts';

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

function assertProductionSecurityHeaders(response: Response): void {
  assert.ok(response.headers.get('content-security-policy'), 'expected content-security-policy header');
  assert.ok(response.headers.get('strict-transport-security'), 'expected strict-transport-security header');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(response.headers.get('cross-origin-embedder-policy'), 'credentialless');
}

test('GET /join/%E0%A4%A returns HTTP 400 HTML with link to /#/ and full security headers', async () => {
  await withServer({ production: true }, async (baseUrl) => {
    const healthBefore = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthBefore.status, 200);
    assert.deepEqual(await healthBefore.json(), { ok: true });

    const response = await fetch(`${baseUrl}/join/%E0%A4%A`);
    assert.equal(response.status, 400);
    assert.match(response.headers.get('content-type') ?? '', /^text\/html/);
    assertProductionSecurityHeaders(response);

    const body = await response.text();
    assert.match(body, /href="\/#\/"/);
    assert.doesNotMatch(body, /%E0%A4%A/);
    assert.doesNotMatch(body, /upstream error/i);

    const healthAfter = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthAfter.status, 200);
    assert.deepEqual(await healthAfter.json(), { ok: true });
  });
});

test('GET /api/invites/%E0%A4%A returns HTTP 400 JSON error with full security headers', async () => {
  await withServer({ production: true }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/invites/%E0%A4%A`);
    assert.equal(response.status, 400);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    assertProductionSecurityHeaders(response);
    assert.deepEqual(await response.json(), { error: 'Invalid URL' });
  });
});

test('malformed URL with XSS payload is not reflected in HTML 400 response', async () => {
  await withServer({ production: true }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/join/%E0%A4%A<script>alert(1)</script>`);
    assert.equal(response.status, 400);
    const body = await response.text();
    assert.doesNotMatch(body, /<script>/i);
    assert.doesNotMatch(body, /alert\(1\)/i);
  });
});

test('valid invite lookup continues to work alongside malformed-URL guard', async () => {
  await withServer({ production: true }, async (baseUrl, db) => {
    const [code] = createRootInvites(db, 1, Date.now());
    const response = await fetch(`${baseUrl}/api/invites/${encodeURIComponent(code)}`);
    assert.equal(response.status, 200);
    const payload = (await response.json()) as { valid: boolean };
    assert.equal(payload.valid, true);
  });
});

test('malformed JSON body still returns JSON error and is not mistaken for URIError', async () => {
  await withServer({ production: true }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/me`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Invalid JSON body.' });
  });
});
