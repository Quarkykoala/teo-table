/** Dynamic Open Graph, Twitter Card, and canonical metadata for /join/:code and /og-invite.png. */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMemberInvite, createRootInvites } from './accounts.ts';
import { createApp, type CreateAppOptions } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import { escapeHtmlAttr } from './inviteMetadata.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const ogImagePath = path.join(repoRoot, 'public', 'og-invite.png');
const homepageHtml = fs
  .readFileSync(path.join(repoRoot, 'index.html'), 'utf-8')
  .replaceAll('%PUBLIC_APP_ORIGIN%', 'https://curiousdates.com');

type Db = CreateAppOptions['db'];

async function withServer(
  options: Omit<CreateAppOptions, 'db'>,
  run: (baseUrl: string, db: Db) => Promise<void>,
): Promise<void> {
  const db = createDatabase(':memory:');
  const app = createApp({
    db,
    passkeys: fakePasskeys(),
    indexHtml: () => homepageHtml,
    ogImagePath,
    ...options,
  });
  app.get('/', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(homepageHtml);
  });
  const server: Server = app.listen(0, '127.0.0.1');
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

test('GET /join/:code renders inviter name, OG/Twitter tags, canonical, and preserves security headers', async () => {
  await withServer({ production: true, publicOrigin: 'https://curiousdates.com' }, async (baseUrl, db) => {
    const [rootCode] = createRootInvites(db, 1, Date.now());
    await joinWithInvite(baseUrl, rootCode, 'Alex');
    const alexRow = db.prepare("SELECT id FROM users WHERE display_name = 'Alex'").get() as { id: string };
    const code = createMemberInvite(db, alexRow.id, Date.now());
    assert.ok(code);

    const response = await fetch(`${baseUrl}/join/${code}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.ok(response.headers.get('strict-transport-security'));

    const html = await response.text();
    assert.match(html, /<title>Alex invited you to TwoTable<\/title>/);
    assert.match(html, /<meta property="og:title" content="Alex invited you to TwoTable" \/>/);
    assert.match(html, /<meta property="og:image" content="https:\/\/curiousdates\.com\/og-invite\.png" \/>/);
    assert.match(html, /<meta property="og:image:width" content="1200" \/>/);
    assert.match(html, /<meta property="og:image:height" content="630" \/>/);
    assert.match(html, /<meta property="og:image:alt" content="[^"]+" \/>/);
    assert.match(html, /<meta property="og:site_name" content="TwoTable" \/>/);
    assert.match(html, new RegExp(`<meta property="og:url" content="https://curiousdates\\.com/join/${code}" />`));
    assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/);
    assert.match(html, /<meta name="twitter:title" content="Alex invited you to TwoTable" \/>/);
    assert.match(html, /<meta name="twitter:image" content="https:\/\/curiousdates\.com\/og-invite\.png" \/>/);
    assert.match(html, new RegExp(`<link rel="canonical" href="https://curiousdates\\.com/join/${code}" />`));

    // No duplicate og:title or canonical tags left over from the base shell.
    assert.equal((html.match(/property="og:title"/g) ?? []).length, 1);
    assert.equal((html.match(/rel="canonical"/g) ?? []).length, 1);
  });
});

test('GET /join/TESTCODE12 returns generic TwoTable invite metadata distinct from /', async () => {
  await withServer({ publicOrigin: 'https://curiousdates.com' }, async (baseUrl) => {
    const [homeRes, inviteRes] = await Promise.all([
      fetch(`${baseUrl}/`),
      fetch(`${baseUrl}/join/TESTCODE12`),
    ]);
    assert.equal(homeRes.status, 200);
    assert.equal(inviteRes.status, 200);

    const homeHtml = await homeRes.text();
    const inviteHtml = await inviteRes.text();
    assert.notEqual(inviteHtml, homeHtml);
    assert.match(inviteHtml, /<meta property="og:title" content="You&#39;re invited to TwoTable" \/>/);
    assert.match(inviteHtml, /<meta name="twitter:title" content="You&#39;re invited to TwoTable" \/>/);
    assert.match(inviteHtml, /<meta property="og:image" content="https:\/\/curiousdates\.com\/og-invite\.png" \/>/);
    assert.match(inviteHtml, /<meta property="og:url" content="https:\/\/curiousdates\.com\/join\/TESTCODE12" \/>/);
    assert.match(inviteHtml, /<link rel="canonical" href="https:\/\/curiousdates\.com\/join\/TESTCODE12" \/>/);
  });
});

test('used invite does not leak claimed status or inviter name', async () => {
  await withServer({ publicOrigin: 'https://twotable.app' }, async (baseUrl, db) => {
    const [rootCode] = createRootInvites(db, 1, Date.now());
    await joinWithInvite(baseUrl, rootCode, 'SecretInviter');
    const inviterRow = db.prepare("SELECT id FROM users WHERE display_name = 'SecretInviter'").get() as { id: string };
    const code = createMemberInvite(db, inviterRow.id, Date.now());
    assert.ok(code);
    await joinWithInvite(baseUrl, code, 'Claimant');

    const response = await fetch(`${baseUrl}/join/${code}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<meta property="og:title" content="You&#39;re invited to TwoTable" \/>/);
    assert.match(html, /<meta property="og:image" content="https:\/\/twotable\.app\/og-invite\.png" \/>/);
    assert.doesNotMatch(html, /SecretInviter/);
    assert.doesNotMatch(html, /Claimant/);
  });
});

test('escapes special HTML characters in inviterName to prevent attribute breakout / XSS', async () => {
  const maliciousName = `Alex "A" <script>alert('xss')</script> & O'Brien`;
  assert.equal(
    escapeHtmlAttr(maliciousName),
    'Alex &quot;A&quot; &lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt; &amp; O&#39;Brien',
  );

  await withServer(
    {
      publicOrigin: 'https://curiousdates.com',
      inviteLookup: () => ({ valid: true, inviterName: maliciousName }),
    },
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/join/ABCDEFGHJK`);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.doesNotMatch(html, /<script>alert/);
      assert.match(
        html,
        /<meta property="og:title" content="Alex &quot;A&quot; &lt;script&gt;alert\(&#39;xss&#39;\)&lt;\/script&gt; &amp; O&#39;Brien invited you to TwoTable" \/>/,
      );
      assert.match(
        html,
        /<meta name="twitter:title" content="Alex &quot;A&quot; &lt;script&gt;alert\(&#39;xss&#39;\)&lt;\/script&gt; &amp; O&#39;Brien invited you to TwoTable" \/>/,
      );
    },
  );
});

test('falls back to generic TwoTable metadata when invite lookup throws an error', async () => {
  await withServer(
    {
      publicOrigin: 'https://curiousdates.com',
      inviteLookup: () => {
        throw new Error('sqlite busy');
      },
    },
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/join/ABCDEFGHJK`);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.match(html, /<meta property="og:title" content="You&#39;re invited to TwoTable" \/>/);
      assert.match(html, /<meta property="og:image" content="https:\/\/curiousdates\.com\/og-invite\.png" \/>/);
    },
  );
});

test('falls back to generic TwoTable metadata when invite lookup exceeds timeout', async () => {
  await withServer(
    {
      publicOrigin: 'https://curiousdates.com',
      inviteLookupTimeoutMs: 25,
      inviteLookup: () =>
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve({ valid: true, inviterName: 'SlowUser' }), 200);
          timer.unref?.();
        }),
    },
    async (baseUrl) => {
      const started = Date.now();
      const response = await fetch(`${baseUrl}/join/ABCDEFGHJK`);
      const elapsed = Date.now() - started;
      assert.equal(response.status, 200);
      assert.ok(elapsed < 150, `Expected fast fallback, took ${elapsed}ms`);
      const html = await response.text();
      assert.match(html, /<meta property="og:title" content="You&#39;re invited to TwoTable" \/>/);
      assert.doesNotMatch(html, /SlowUser/);
    },
  );
});

test('GET /og-invite.png returns a 1200x630 PNG under 300 KB with 24h public cache headers', async () => {
  await withServer({}, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/og-invite.png`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=86400');

    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.ok(bytes.byteLength > 0 && bytes.byteLength < 300 * 1024, `PNG size ${bytes.byteLength} should be < 300 KB`);
    // PNG magic signature + IHDR width/height at offsets 16..24 (big-endian uint32).
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    assert.equal(view.getUint32(0), 0x89504e47);
    assert.equal(view.getUint32(16), 1200);
    assert.equal(view.getUint32(20), 630);
  });
});
